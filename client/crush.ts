/** Reads the sessions of Crush. Each project has a database of its own (<project>/.crush/crush.db), and projects.json in Crush's data folder lists them. */
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const crushDir = () => process.env.CRUSH_GLOBAL_CONFIG || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "crush");
const crushData = () => process.env.CRUSH_GLOBAL_DATA || join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "crush");
export const isCrushFile = (path: string) => /[\\/]crush\.db$/.test(path);

/** The projects that Crush was used in, each with its database. */
function crushProjects(): { path: string; file: string }[] {
	try {
		const { projects = [] } = JSON.parse(readFileSync(join(crushData(), "projects.json"), "utf8")) as { projects?: { path?: unknown; data_dir?: unknown }[] };
		return projects.flatMap(({ path, data_dir }) => (typeof path === "string" && typeof data_dir === "string" ? [{ path, file: join(resolve(path, data_dir), "crush.db") }] : []));
	} catch { return []; }
}
/** The databases that changed since then. */
export function crushFiles(since: number): string[] {
	const changed = (file: string) => Math.max(...[file, `${file}-wal`].map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1));
	return crushProjects().map((p) => p.file).filter((file) => existsSync(file) && changed(file) >= since);
}
/** The database of the project that this folder is in, or null. */
export function crushFileOf(cwd: string): string | null {
	const inside = crushProjects().filter(({ path, file }) => (cwd === path || cwd.startsWith(path + sep)) && existsSync(file));
	return inside.sort((a, b) => b.path.length - a.path.length)[0]?.file ?? null;
}

interface Part { type?: string; data?: { text?: unknown; name?: string; input?: unknown } }
export interface CrushRow { id: string; session_id: string; parent: string | null; role: string; parts: string; created_at: number; updated_at: number; before: number }

/** One message -> its prompt, or its reply and tool calls. Crush keeps the time in whole seconds, so the order within one second goes into the milliseconds. */
export function crushEvents({ id, session_id, parent, role, parts, created_at, before }: CrushRow, cwd: string | null): XmEvent[] {
	const blocks = JSON.parse(parts) as Part[];
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `crush:${id}:${n}`, session_id: parent ?? session_id, ts: new Date(created_at * 1000 + Math.min(before, 999)).toISOString(), kind, tool, text,
		project: projectOf(cwd), cwd, machine: MACHINE, client: "crush" });
	const text = blocks.map((b) => (b.type === "text" && typeof b.data?.text === "string" ? b.data.text : "")).filter(Boolean).join("\n").trim();
	const spoken = !text ? [] : [parent ? event(0, "tool", "subagent", clip(text, MAX_REPLY)) : role === "user" ? event(0, "prompt", null, clip(text, MAX_PROMPT)) : event(0, "reply", null, clip(text, MAX_REPLY))];
	if (role === "user") return spoken;
	return [...spoken, ...blocks.filter((b) => b.type === "tool_call").map(({ data }, i) =>
		event(i + 1, "tool", data?.name ?? "unknown", clip(typeof data?.input === "string" ? data.input : JSON.stringify(data?.input ?? {}), MAX_TOOL)))];
}

/** The messages that changed since then, oldest first. Left out: answers that are still being written, summaries, and sessions that a webhook or a chat started. */
export function crushMessages(file: string, since: number): { events: XmEvent[]; newest: number } {
	const db = new Database(file, { readonly: true }), cwd = crushProjects().find((p) => p.file === file)?.path ?? null;
	try {
		db.run("PRAGMA busy_timeout = 3000");
		const columns = (table: string) => (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
		// Older versions of Crush have no such columns.
		const own = columns("sessions").includes("channel") ? "AND coalesce(s.channel, '') = '' AND coalesce(p.channel, '') = ''" : "";
		const spoken = columns("messages").includes("is_summary_message") ? "AND m.is_summary_message = 0" : "";
		const rows = db.query(`WITH places AS (SELECT rowid AS place, row_number() OVER (PARTITION BY created_at ORDER BY rowid) - 1 AS before FROM messages)
			SELECT m.id, m.session_id, s.parent_session_id AS parent, m.role, m.parts, m.created_at, m.updated_at, places.before
			FROM messages m JOIN places ON places.place = m.rowid JOIN sessions s ON s.id = m.session_id LEFT JOIN sessions p ON p.id = s.parent_session_id
			WHERE m.updated_at >= ? AND (m.role = 'user' OR (m.role = 'assistant' AND m.finished_at IS NOT NULL)) ${own} ${spoken}
			ORDER BY m.created_at, m.rowid`).all(Math.floor(since / 1000)) as CrushRow[];
		return { events: rows.flatMap((row) => { try { return crushEvents(row, cwd); } catch { return []; } }), newest: Math.max(0, ...rows.map((r) => r.updated_at * 1000)) };
	} finally { db.close(); }
}
