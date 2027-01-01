/**
 * Reads the sessions of Cline ($CLINE_DIR/data/sessions/<session>). A session is a folder: <session>.json says where it ran, <session>.messages.json
 * holds its messages, and each subagent has a messages file of its own. Cline writes the whole file again at every change.
 */
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { clineCount, countsFor } from "./tokens";

export const clineDir = () => process.env.CLINE_DIR || join(homedir(), ".cline");
const dataDir = () => process.env.CLINE_DATA_DIR || join(clineDir(), "data");
const sessionsDir = () => process.env.CLINE_SESSION_DATA_DIR || join(dataDir(), "sessions");
/** Where `install` puts the plugin and the MCP server. */
export const clinePlugin = () => join(clineDir(), "plugins", "extra-memory.js");
export const clineMcp = () => process.env.CLINE_MCP_SETTINGS_PATH || join(dataDir(), "settings", "cline_mcp_settings.json");
export const clineSession = (id: string) => join(sessionsDir(), id, `${id}.messages.json`);
export const isClineFile = (path: string) => path.endsWith(".messages.json");
export const isClineSubagent = (path: string) => basename(path) !== `${basename(dirname(path))}.messages.json`;
/** The messages files of a session: its own, and those of its subagents. */
export const clineSessionFiles = async (id: string) => (await readdir(join(sessionsDir(), id)).catch(() => [])).filter(isClineFile).map((name) => join(sessionsDir(), id, name));

/** Cline can also answer other people in Telegram or Slack, and run by itself on a schedule: those sessions have another source, or a trigger. */
const OWN_SOURCES = new Set(["cli", "core", "desktop", "ide", "jetbrains", "kanban", "neovim", "vscode", "web"]);

interface Manifest { source?: string; cwd?: string; metadata?: { sessionHistoryOrigin?: { trigger?: string } } }
interface Block { type?: string; text?: unknown; id?: string; name?: string; input?: unknown }
interface Message { id?: string; role?: string; ts?: number; content?: string | Block[]; metadata?: { displayRole?: string }; modelInfo?: { id?: unknown }; metrics?: unknown }

/** What the session's own file says, or null when the person did not start it, or that is not known. */
export async function clineManifest(messages: string): Promise<Manifest | null> {
	const dir = dirname(messages);
	const manifest = await (Bun.file(join(dir, `${basename(dir)}.json`)).json() as Promise<Manifest>).catch(() => null);
	return manifest && OWN_SOURCES.has(manifest.source ?? "") && !manifest.metadata?.sessionHistoryOrigin?.trigger ? manifest : null;
}

/** The messages files that changed since then. */
export async function* clineFiles(since: number): AsyncGenerator<string> {
	for (const session of await readdir(sessionsDir()).catch(() => [])) {
		for (const path of await clineSessionFiles(session)) if (((await stat(path).catch(() => null))?.mtimeMs ?? -1) >= since) yield path;
	}
}

/** Cline puts the prompt between marks, with the mode in the first one. */
const typed = (text: string) => text.match(/<user_input[^>]*>([\s\S]*?)<\/user_input>/)?.[1] ?? text;
/** Text that Cline adds in the user's name: a hook's, or the reminder to end a run with the tool below. */
const isAdded = ({ metadata }: Message, text: string) => metadata?.displayRole === "system" || /^(?:\[SYSTEM\]|<hook_context)/.test(text);
/** Without a person to answer, Cline has its model end a run with this tool, which holds the last answer. */
const LAST_ANSWER = "submit_and_exit";

/** The messages of a file from `since` on -> prompts, replies and tool calls. Those of a subagent are part of the session that started it. */
export async function clineEvents(path: string, since = 0): Promise<{ events: XmEvent[]; newest: number }> {
	const session = basename(dirname(path)), child = isClineSubagent(path);
	const manifest = await clineManifest(path), events: XmEvent[] = [];
	let newest = 0;
	if (manifest === null) return { events, newest };
	const { messages = [] } = await Bun.file(path).json() as { messages?: Message[] };
	const cwd = manifest.cwd ?? null, count = countsFor(events);
	for (const message of messages) {
		const { id, role, ts, content } = message;
		if (!id || !ts || ts < since || (role !== "user" && role !== "assistant")) continue;
		newest = Math.max(newest, ts);
		let n = 0;
		const add = (kind: XmEvent["kind"], tool: string | null, text: string) => events.push({ uuid: `cline:${id}:${ts}:${n++}`, session_id: session, ts: new Date(ts).toISOString(),
			kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "cline" });
		const say = (text: string) => { if (text.trim()) child ? add("tool", "subagent", clip(text.trim(), MAX_REPLY)) : add(role === "user" ? "prompt" : "reply", null, clip(text.trim(), role === "user" ? MAX_PROMPT : MAX_REPLY)); };
		const blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
		const text = blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
		if (role === "user") { if (!isAdded(message, text)) say(typed(text)); continue; }
		say(text);
		for (const block of blocks.filter((b) => b?.type === "tool_use")) {
			const summary = (block.input as { summary?: unknown } | null)?.summary;
			if (block.name === LAST_ANSWER && typeof summary === "string") say(summary);
			else add("tool", block.name ?? "unknown", clip(JSON.stringify(block.input ?? {}), MAX_TOOL));
		}
		count(clineCount({ id: `cline:${id}:${ts}`, at: ts, model: message.modelInfo?.id }, message.metrics));
	}
	return { events, newest };
}
