/** Reads the sessions of Hermes Agent: one database for each of its profiles. */
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TokenCount } from "../server/event";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { openclawCount } from "./tokens";

export const hermesDir = () => process.env.HERMES_HOME || join(homedir(), ".hermes");
export const hermesConfig = () => join(hermesDir(), "config.yaml");
export const isHermesFile = (path: string) => /[\\/]state\.db$/.test(path);

/** Where a person sits at this machine. Elsewhere Hermes answers others in a messenger, runs on a schedule or serves a program. */
const LOCAL = ["acp", "cli", "desktop", "tui", "webui"];
export const isLocalHermes = (source: string) => LOCAL.includes(source);

/** The databases that changed since then. */
export function hermesFiles(since: number): string[] {
	const profiles = join(hermesDir(), "profiles");
	const dirs = [hermesDir(), ...(existsSync(profiles) ? readdirSync(profiles).map((name) => join(profiles, name)) : [])];
	return dirs.map((dir) => join(dir, "state.db")).filter((file) => existsSync(file) && [file, `${file}-wal`].some((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since));
}

interface Session { id: string; source: string; parent: string | null; cwd: string | null }
interface Row { session_id: string; role: string; content: string | null; tool_calls: string | null; at: number }

/** Hermes keeps a message with pictures as JSON behind a mark. */
function textOf(content: string | null): string {
	if (!content?.startsWith("\0json:")) return (content ?? "").trim();
	const parts = JSON.parse(content.slice(6)) as unknown;
	return (Array.isArray(parts) ? parts : []).map((p: { type?: string; text?: unknown }) => (p?.type === "text" && typeof p.text === "string" ? p.text : "")).filter(Boolean).join("\n").trim();
}
const isSummary = (row: Row) => /\[CONTEXT COMPACTION|^\[CONTEXT SUMMARY\]:|\[END OF PRIOR CONTEXT — COMPACTION SUMMARY/.test((row.content ?? "").replace(/^\0json:/, ""));
const keyOf = (row: Row) => JSON.stringify([row.role, row.content ?? "", row.tool_calls ?? ""]);

/** Hermes writes copies in one go. No person types a message as fast. */
const COPY_GAP_S = 0.5;
/**
 * The messages that were said, each once. When Hermes shortens a session, it writes a summary with copies of the first and the last messages around it.
 * A session that branched off begins with copies of the other one's.
 */
export function saidIn(rows: Row[], parent: Row[] = []): Row[] {
	const known = new Set(parent.map(keyOf)), times = new Set(parent.map((row) => `${row.at} ${keyOf(row)}`)), said: Row[] = [];
	let copying = parent.length > 0, last = rows[0]?.at ?? 0;
	for (const row of rows) {
		if (isSummary(row)) {
			// Copies of the first messages stand before the summary.
			for (let n = Math.floor(said.length / 2); n > 0; n--) {
				if (said.slice(-n).every((r, i) => keyOf(r) === keyOf(said[i]))) { said.length -= n; break; }
			}
			copying = true;
			for (const r of said) known.add(keyOf(r));
		} else if (!copying || !known.has(keyOf(row)) || (row.at - last > COPY_GAP_S && !times.has(`${row.at} ${keyOf(row)}`))) {
			copying = false;
			said.push(row);
		}
		last = row.at;
	}
	return said;
}

function eventsOf(row: Row, nth: number, session: Session, top: Session): XmEvent[] {
	const sub = session !== top, { cwd } = top;
	let n = 0;
	const event = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		// Hermes can write a session again, with new numbers and times, so what was said is the id.
		uuid: `hermes:${session.id}:${Bun.hash(keyOf(row)).toString(36)}:${nth}:${n++}`,
		session_id: top.id, ts: new Date(row.at * 1000).toISOString(), kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "hermes" });
	const text = textOf(row.content);
	const spoken = !text ? [] : [sub ? event("tool", "subagent", clip(text, MAX_REPLY)) : row.role === "user" ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY))];
	const calls = JSON.parse(row.tool_calls || "[]") as { function?: { name?: string; arguments?: unknown } }[];
	return [...spoken, ...calls.filter((c) => c?.function).map(({ function: f }) =>
		event("tool", f!.name ?? "unknown", clip(typeof f!.arguments === "string" ? f!.arguments : JSON.stringify(f!.arguments ?? {}), MAX_TOOL)))];
}

/** What is new since then in the sessions of the person, oldest first within a session. */
export function hermesMessages(file: string, since: number): { events: XmEvent[]; counts: TokenCount[]; newest: number } {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		const columns = new Set((db.query("PRAGMA table_info(sessions)").all() as { name: string }[]).map((c) => c.name));
		const sessions = new Map((db.query(`SELECT id, source, parent_session_id AS parent, ${columns.has("cwd") ? "cwd" : "NULL AS cwd"} FROM sessions`).all() as Session[]).map((s) => [s.id, s]));
		// A session that branched off has no folder of its own.
		for (const s of sessions.values()) for (let up = sessions.get(s.parent ?? ""), n = 0; !s.cwd && up && n < 20; up = sessions.get(up.parent ?? ""), n++) s.cwd = up.cwd;
		/** The session that a person sees, or null when there is none. */
		const topOf = (session: Session): Session | null => {
			for (let s: Session | undefined = session, n = 0; s && n < 20; n++) {
				if (isLocalHermes(s.source)) return s;
				if (s.source !== "subagent") return null;
				s = sessions.get(s.parent ?? "");
			}
			return null;
		};
		const rowsOf = (id: string) => db.query("SELECT session_id, role, content, tool_calls, timestamp AS at FROM messages WHERE session_id = ? AND role IN ('user', 'assistant') ORDER BY id").all(id) as Row[];
		const changed = db.query("SELECT session_id AS id, max(timestamp) AS newest FROM messages WHERE timestamp >= ? GROUP BY session_id ORDER BY min(timestamp)").all(since / 1000) as { id: string; newest: number }[];
		const events: XmEvent[] = [];
		let newest = 0;
		for (const { id, newest: last } of changed) {
			newest = Math.max(newest, last * 1000);
			const session = sessions.get(id), top = session && topOf(session);
			if (!session || !top) continue;
			const times = new Map<string, number>();
			for (const row of saidIn(rowsOf(id), session === top && session.parent ? rowsOf(session.parent) : [])) {
				const key = keyOf(row), nth = times.get(key) ?? 0;
				times.set(key, nth + 1);
				if (row.at * 1000 < since) continue;
				try { events.push(...eventsOf(row, nth, session, top)); } catch { /* one damaged message leaves the others */ }
			}
		}
		// What each model took in a session so far. Older versions of Hermes have no such table.
		const counted = !db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_model_usage'").get() ? [] : db.query(`SELECT session_id, model, max(last_seen) AS at, sum(input_tokens) AS input, sum(output_tokens) AS output, sum(cache_read_tokens) AS cacheRead, sum(cache_write_tokens) AS cacheWrite
			FROM session_model_usage GROUP BY session_id, model HAVING max(last_seen) >= ?`).all(since / 1000) as (Record<string, unknown> & { session_id: string; model: string; at: number })[];
		const counts = counted.flatMap((row) => {
			const session = sessions.get(row.session_id), top = session && topOf(session), count = top && openclawCount({ id: `hermes:${row.session_id}:${row.model}`, at: row.at * 1000, model: row.model }, row);
			return count ? [{ ...count, session_id: top.id }] : [];
		});
		return { events, counts, newest };
	} finally { db.close(); }
}
