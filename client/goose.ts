/** Reads the sessions of goose: one database for its terminal and its desktop app. */
import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

const root = () => process.env.GOOSE_PATH_ROOT;
export const gooseDir = () => (root() ? join(root()!, "config") : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "goose"));
export const gooseConfig = () => join(gooseDir(), "config.yaml");
/** goose reads plugins of the user only here, whatever its other folders are. */
export const goosePluginDir = () => join(homedir(), ".agents", "plugins", "extra-memory");
export const gooseHooks = () => join(goosePluginDir(), "hooks", "hooks.json");
export const gooseDb = () => join(root() ? join(root()!, "data") : join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "goose"), "sessions", "sessions.db");
export const isGooseFile = (path: string) => /[\\/]sessions[\\/]sessions\.db$/.test(path);

/** The database, when it changed since then. */
export function gooseFiles(since: number): string[] {
	const file = gooseDb();
	return existsSync(file) && [file, `${file}-wal`].some((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since) ? [file] : [];
}

interface Session { id: string; type: string; parent: string | null; cwd: string | null; created_at: string }
interface Row { message_id: string | null; session_id: string; role: string; content: string; created: number; metadata: string | null; saved: string }
interface Block { type?: string; text?: unknown; id?: string; toolCall?: { value?: { name?: string; arguments?: unknown } } }

/** goose numbers the sessions of a day (20261231_1), so two machines have the same ids. The time at which it began tells them apart. */
export const gooseId = (id: string, created: string) => `${id}-${(Bun.hash.crc32(`${id} ${created}`) >>> 0).toString(16).padStart(8, "0")}`;
/** The id that goose itself knows. */
export const gooseOwnId = (id: string) => id.replace(/-[0-9a-f]{8}$/, "");

function gooseEvents(row: Row, session: Session, top: Session, before: number): XmEvent[] {
	const metadata = JSON.parse(row.metadata || "{}") as { userVisible?: boolean };
	if (metadata.userVisible === false) return []; // what goose tells the model by itself: the time, summaries, reminders
	const blocks = JSON.parse(row.content) as Block[], sub = session !== top;
	const session_id = gooseId(top.id, top.created_at), at = row.created > 1e11 ? row.created : row.created * 1000;
	const event = (kind: XmEvent["kind"], tool: string | null, text: string, key = ""): XmEvent => ({
		// goose writes all messages again when it shortens a session, so the number of a row is no id. Some local models give every answer the same id.
		uuid: `goose:${session_id}:${row.message_id ?? ""}:${row.created}:${Bun.hash(`${kind} ${tool} ${key} ${text}`).toString(36)}`,
		session_id, ts: new Date(at + Math.min(before, 999)).toISOString(), kind, tool, text,
		project: projectOf(session.cwd), cwd: session.cwd, machine: MACHINE, client: "goose" });
	const text = blocks.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").replace(/^Subagent ID: \S+\s+/, "").trim();
	const spoken = !text ? [] : [sub ? event("tool", "subagent", clip(text, MAX_REPLY)) : row.role === "user" ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY))];
	return [...spoken, ...blocks.filter((b) => b.type === "toolRequest" && b.toolCall?.value).map(({ id, toolCall }) =>
		event("tool", toolCall!.value!.name ?? "unknown", clip(JSON.stringify(toolCall!.value!.arguments ?? {}), MAX_TOOL), id))];
}

/** The messages saved since then, oldest first. Left out: hidden sessions, and chats that goose answers for others through a gateway. */
export function gooseMessages(file: string, since: number): { events: XmEvent[]; newest: number } {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		const columns = (table: string) => new Set((db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
		// Older versions of goose have no such columns.
		const has = columns("sessions"), metadata = columns("messages").has("metadata_json") ? "metadata_json" : "NULL", messageId = columns("messages").has("message_id") ? "message_id" : "NULL";
		const sessions = new Map((db.query(`SELECT id, ${has.has("session_type") ? "session_type" : "'user'"} AS type, ${has.has("parent_session_id") ? "parent_session_id" : "NULL"} AS parent,
			working_dir AS cwd, CAST(created_at AS TEXT) AS created_at FROM sessions`).all() as Session[]).map((s) => [s.id, s]));
		/** The session that a person sees, or null when there is none. */
		const topOf = (session: Session): Session | null => {
			for (let s: Session | undefined = session, n = 0; s && n < 20; n++) {
				if (s.type === "hidden" || s.type === "gateway") return null;
				if (s.type !== "sub_agent") return s;
				s = sessions.get(s.parent ?? "");
			}
			return null;
		};
		const from = new Date(Math.max(0, since)).toISOString().slice(0, 19).replace("T", " ");
		const rows = db.query(`SELECT ${messageId} AS message_id, session_id, role, content_json AS content, created_timestamp AS created, ${metadata} AS metadata, CAST(timestamp AS TEXT) AS saved
			FROM messages WHERE timestamp >= ? ORDER BY created_timestamp, id`).all(from) as Row[];
		let second = -1, before = 0, newest = 0;
		const events = rows.flatMap((row) => {
			before = row.created === second ? before + 1 : 0;
			second = row.created;
			newest = Math.max(newest, Date.parse(`${row.saved.slice(0, 19).replace(" ", "T")}Z`) || 0);
			const session = sessions.get(row.session_id), top = session ? topOf(session) : null;
			try { return session && top ? gooseEvents(row, session, top, before) : []; } catch { return []; }
		});
		return { events, newest };
	} finally { db.close(); }
}
