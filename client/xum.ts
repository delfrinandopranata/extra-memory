/**
 * Reads the chats of Xum, called Mux before (~/.xum/sessions/<workspace>/chat.jsonl). Xum writes an answer when it is complete, and can replace
 * lines and move old ones to chat-archive.jsonl, so a chat is read by the time of its messages. It has no hook that fits us: our MCP
 * server looks at the chats while Xum runs, and so does every run of ingest.ts.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

/** As Xum chooses it: the folder of Mux is used where there is none of Xum. */
export function xumDir(home = homedir()): string {
	const named = process.env.XUM_ROOT || process.env.MUX_ROOT, dirs = [join(home, ".xum"), join(home, ".mux")];
	return named || (dirs.find((dir) => existsSync(dir)) ?? dirs[0]!);
}
export const isXumFile = (path: string) => /[\\/]sessions[\\/][^\\/]+[\\/]chat\.jsonl$/.test(path);

const mtime = (path: string) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? null;

/** The chats that changed since `since`, those of subagents included. */
export function xumFiles(since: number, dir = xumDir()): string[] {
	const root = join(dir, "sessions");
	if (!existsSync(root)) return [];
	return readdirSync(root).map((name) => join(root, name, "chat.jsonl")).filter((file) => (mtime(file) ?? -1) >= since);
}

/** When Xum last wrote a chat, or null. */
export function xumChanged(dir = xumDir()): number | null {
	return Math.max(0, ...xumFiles(0, dir).map((file) => mtime(file) ?? 0)) || null;
}

interface Workspace { id?: string; path?: string; parentWorkspaceId?: string; project: string }

/** Every workspace, with the folder of its project. */
function workspaces(dir: string): Workspace[] {
	try {
		const { projects = [] } = JSON.parse(readFileSync(join(dir, "config.json"), "utf8")) as { projects?: [string, { workspaces?: Omit<Workspace, "project">[] }][] };
		return projects.flatMap(([project, { workspaces: all = [] }]) => all.map((w) => ({ ...w, project })));
	} catch { return []; } // none yet
}

/** The folder of the project that this copy of it (a worktree of Xum) belongs to. Null for any other folder. */
export function xumProject(cwd: string, dir = xumDir()): string | null {
	const found = workspaces(dir).find(({ path }) => path && `${cwd}/`.startsWith(`${path}/`));
	return found?.project.startsWith("/") ? found.project : null;
}

type Part = { type?: string; text?: string; timestamp?: number; toolCallId?: string; toolName?: string; input?: unknown };
interface Message {
	id?: string; role?: string; parts?: Part[];
	metadata?: { timestamp?: number; synthetic?: boolean; compactionBoundary?: boolean; muxMetadata?: { type?: string } };
}

/** What Xum wrote itself: wake-ups, warnings, and the request and the summary that shorten a chat. */
const isOurs = ({ metadata: m }: Message) => !m?.synthetic && !m?.compactionBoundary && !/^compaction-/.test(m?.muxMetadata?.type ?? "");

/** The events of the messages from `since` on, and the time of the newest message. `seen` is when the chat was last read. */
export async function xumEvents(file: string, since = 0, seen = 0): Promise<{ events: XmEvent[]; newest: number }> {
	const id = basename(dirname(file)), all = new Map(workspaces(dirname(dirname(dirname(file)))).map((w) => [w.id, w]));
	let top = all.get(id), child = false;
	for (let n = 0; top?.parentWorkspaceId && n < 20; n++) { child = true; top = all.get(top.parentWorkspaceId) ?? { id: top.parentWorkspaceId, project: top.project }; }
	// The project's own folder, not the copy that Xum made of it, so that names and private folders hold.
	const cwd = top?.project.startsWith("/") ? top.project : null;
	const base = { session_id: top?.id ?? id, project: projectOf(cwd), cwd, machine: MACHINE, client: "xum" };
	const events: XmEvent[] = [];
	let newest = 0;
	const archive = join(dirname(file), "chat-archive.jsonl");
	for (const path of [...(mtime(archive) ?? -1) > seen ? [archive] : [], file]) {
		for (const line of (await Bun.file(path).text()).split("\n")) {
			let message: Message;
			try { message = JSON.parse(line) as Message; } catch { continue; } // empty, or not complete yet
			const at = message.metadata?.timestamp;
			if (!message.id || !at || !Array.isArray(message.parts)) continue;
			newest = Math.max(newest, at);
			if (at < since || !isOurs(message)) continue;
			const user = message.role === "user";
			message.parts.forEach((part, i) => {
				const event = { ...base, uuid: `xum:${message.id}:${i}`, ts: new Date(part.timestamp ?? at).toISOString() };
				if (part.type === "text" && part.text?.trim()) {
					events.push(child ? { ...event, kind: "tool", tool: "subagent", text: clip(part.text.trim(), MAX_REPLY) }
						: { ...event, kind: user ? "prompt" : "reply", tool: null, text: clip(part.text.trim(), user ? MAX_PROMPT : MAX_REPLY) });
				} else if (part.type === "dynamic-tool") {
					const { script, ...rest } = (part.input ?? {}) as { script?: unknown }; // other tools name it `command`
					events.push({ ...event, kind: "tool", tool: part.toolName ?? "unknown", text: clip(JSON.stringify(part.toolName === "bash" ? { command: script, ...rest } : part.input ?? {}), MAX_TOOL) });
				}
			});
		}
	}
	return { events, newest };
}
