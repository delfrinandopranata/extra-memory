/**
 * Reads the chats of nanobot: one database for each of its workspaces (~/.nanobot/sessions/<workspace>/sessions.sqlite3). nanobot has no hook
 * that fits us: our MCP server looks at the chats while nanobot runs, and so does every run of ingest.ts.
 */
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const nanobotDir = () => join(homedir(), ".nanobot");
export const nanobotConfig = () => join(nanobotDir(), "config.json");
/** nanobot reads the skills in its workspace, which its settings can name. */
export function nanobotSkill(): string {
	let workspace: unknown;
	try { workspace = (JSON.parse(readFileSync(nanobotConfig(), "utf8")) as { agents?: { defaults?: { workspace?: unknown } } }).agents?.defaults?.workspace; } catch { /* no settings yet */ }
	return join(typeof workspace === "string" && workspace ? workspace.replace(/^~(?=\/|$)/, homedir()) : join(nanobotDir(), "workspace"), "skills", "extra-memory", "SKILL.md");
}
export const isNanobotFile = (path: string) => /[\\/]sessions\.sqlite3$/.test(path);

const mtime = (file: string) => Math.max(...[file, `${file}-wal`].map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0));

/** The databases that changed since then. */
export function nanobotFiles(since: number, dir = join(nanobotDir(), "sessions")): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).map((name) => join(dir, name, "sessions.sqlite3")).filter((file) => existsSync(file) && mtime(file) >= since);
}

/** When nanobot last wrote a chat, or null. */
export const nanobotChanged = (): number | null => Math.max(0, ...nanobotFiles(0).map(mtime)) || null;

/** Where a person sits at this machine. Elsewhere nanobot answers others in a messenger, or works on a schedule. */
const isLocal = (key: string) => /^(?:acp|cli|tui|webui|websocket):/.test(key);

interface Session { key: string; created_at: string; metadata: { parent_session_key?: unknown; subagent_task?: { created_at?: unknown }; workspace_scope?: { project_path?: unknown } } }
interface Message {
	role?: string; content?: unknown; timestamp?: string; _hidden_history?: unknown; _meta?: { timestamp?: string }; _runtime_context?: { suffix?: unknown };
	tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[];
}

/** nanobot names its first chat cli:direct on every machine and in every workspace. The time at which it began tells them apart. */
const idOf = ({ key, created_at }: Session) => `${key.replace(/[^\w-]+/g, "-").slice(0, 80)}-${(Bun.hash.crc32(`${key} ${created_at}`) >>> 0).toString(16).padStart(8, "0")}`;
/** The name that nanobot itself knows. */
export const nanobotKey = (id: string) => id.replace(/-[0-9a-f]{8}$/, "").replace("-", ":");

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { type?: string; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? part.text : "")).filter(Boolean).join("\n") : "");

/** What is new since then in the chats of the person, oldest first within a chat. */
export function nanobotMessages(file: string, since: number): { events: XmEvent[]; newest: number } {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		if (!db.query("SELECT 1 FROM sqlite_master WHERE name = 'messages'").get()) return { events: [], newest: 0 };
		const sessions = new Map((db.query("SELECT key, created_at, metadata FROM sessions").all() as { key: string; created_at: string; metadata: string }[])
			.map((s): [string, Session] => [s.key, { ...s, metadata: JSON.parse(s.metadata || "{}") }]));
		/** The chat that a person sees, or null when there is none. */
		const topOf = (session: Session): Session | null => {
			for (let s: Session | undefined = session, n = 0; s && n < 20; n++) {
				if (typeof s.metadata.parent_session_key !== "string") return isLocal(s.key) ? s : null;
				s = sessions.get(s.metadata.parent_session_key);
			}
			return null;
		};
		const events: XmEvent[] = [];
		const folders = new Map<string, string | null>();
		const mine = [...sessions.values()].map((session) => ({ session, top: topOf(session) })).filter((s): s is { session: Session; top: Session } => s.top !== null);
		for (const { session, top } of mine.sort((a, b) => Number(a.top !== a.session) - Number(b.top !== b.session))) {
			const sub = top !== session, scope = (session.metadata.workspace_scope ?? top.metadata.workspace_scope)?.project_path;
			let cwd = typeof scope === "string" ? scope : folders.get(top.key) ?? null, at = Number(session.metadata.subagent_task?.created_at) * 1000 || 0;
			for (const { position, record } of db.query("SELECT position, record FROM messages WHERE session_key = ? ORDER BY position").all(session.key) as { position: number; record: string }[]) {
				let m: Message;
				try { m = JSON.parse(record) as Message; } catch { continue; } // one damaged message leaves the others
				// A whole turn is saved at once, within a millisecond, and the messages of a subagent have no time: one millisecond apart, they keep their order.
				at = Math.max(Date.parse(m.timestamp ?? m._meta?.timestamp ?? "") || 0, at + 1);
				let text = textOf(m.content), n = 0;
				const added = m._runtime_context?.suffix;
				if (typeof added === "string" && added) {
					const folder = /^Current project \(JSON path\): (".*")$/m.exec(added)?.[1];
					try { if (folder) cwd = JSON.parse(folder) as string; } catch { /* as before */ }
					text = text.replace(added, "");
				}
				text = text.trim();
				if (at < since || at < 2 || m._hidden_history || (m.role !== "user" && m.role !== "assistant")) continue;
				// A copied chat begins with the same messages.
				const id = Bun.hash(JSON.stringify([m.role, m.timestamp ?? [session.key, session.created_at, position], text, m.tool_calls?.map((call) => call.id)])).toString(36);
				const add = (kind: XmEvent["kind"], tool: string | null, said: string) => {
					events.push({ uuid: `nanobot:${id}:${n}`, session_id: idOf(top), ts: new Date(n++ ? ++at : at).toISOString(), kind, tool, text: said,
						project: projectOf(cwd), cwd, machine: MACHINE, client: "nanobot" });
				};
				if (text && m.role === "user" && !sub) add("prompt", null, clip(text, MAX_PROMPT));
				if (text && m.role === "assistant") add(sub ? "tool" : "reply", sub ? "subagent" : null, clip(text, MAX_REPLY));
				if (m.role === "assistant") for (const { function: f } of m.tool_calls ?? []) if (f) add("tool", f.name ?? "unknown", clip(typeof f.arguments === "string" ? f.arguments : JSON.stringify(f.arguments ?? {}), MAX_TOOL));
			}
			folders.set(session.key, cwd);
		}
		return { events, newest: events.reduce((newest, e) => Math.max(newest, Date.parse(e.ts)), 0) };
	} finally { db.close(); }
}
