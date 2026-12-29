/**
 * Reads the threads of Zed's own agent. Zed has no hooks, but keeps its threads in a SQLite database, one compressed JSON text each.
 * Its MCP server looks there while Zed runs, and so does every run of ingest.ts.
 */
import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const zedThreads = () => join(process.platform === "darwin" ? join(homedir(), "Library", "Application Support", "Zed")
	: join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "zed"), "threads", "threads.db");

/** Zed saves a thread while the answer is still coming in. The last turn counts as finished when nothing changed for this long. */
export const QUIET_MS = 2 * 60_000;

type Part = { Text?: string; ToolUse?: { name?: string; input?: unknown; raw_input?: string } };
interface Message { User?: { id?: string; content?: Part[] }; Agent?: { content?: Part[] } }
export interface ZedRow { id: string; updated_at: string; created_at?: string | null; parent_id?: string | null; folder_paths?: string | null; folder_paths_order?: string | null; data_type: string; data: Uint8Array }

/** The first folder of the window. Zed sorts the paths and keeps the order in which they are shown beside them. */
function folderOf({ folder_paths, folder_paths_order }: ZedRow): string | null {
	const paths = (folder_paths ?? "").split("\n"), order = (folder_paths_order ?? "").split(",").map(Number);
	return paths[Math.max(0, order.indexOf(0))] || null;
}

/**
 * One thread -> its events. Zed keeps no time per message: the first prompt gets the thread's start, and the others the time of the last change,
 * in their order. An event that is stored already keeps its time, so a thread that goes on is right to the turn.
 */
export function zedEvents(row: ZedRow, finished: boolean): XmEvent[] {
	const text = new TextDecoder().decode(row.data_type === "zstd" ? Bun.zstdDecompressSync(row.data) : row.data);
	let messages = (JSON.parse(text) as { messages?: (Message | string)[] }).messages ?? [];
	if (!finished) messages = messages.slice(0, Math.max(0, messages.findLastIndex((m) => typeof m === "object" && m?.User)));
	const cwd = folderOf(row), child = Boolean(row.parent_id);
	const found: Pick<XmEvent, "uuid" | "kind" | "tool" | "text">[] = [];
	let turn = "", n = 0;
	const add = (kind: XmEvent["kind"], tool: string | null, value: string) => { found.push({ uuid: `zed:${turn}:${n++}`, kind, tool, text: value }); };
	for (const message of messages) {
		if (typeof message !== "object" || message === null) continue; // "Resume"
		const user = message.User;
		if (user) { turn = user.id ?? ""; n = 0; }
		if (!turn) continue;
		if (user) {
			const prompt = (user.content ?? []).map((part) => part.Text ?? "").join("").trim();
			if (prompt) add(child ? "tool" : "prompt", child ? "subagent" : null, clip(prompt, child ? MAX_REPLY : MAX_PROMPT));
			else n++;
		}
		for (const { Text, ToolUse } of message.Agent?.content ?? []) {
			if (typeof Text === "string" && Text.trim()) add(child ? "tool" : "reply", child ? "subagent" : null, clip(Text.trim(), MAX_REPLY));
			if (ToolUse) add("tool", ToolUse.name ?? "unknown", clip(ToolUse.raw_input || JSON.stringify(ToolUse.input ?? {}), MAX_TOOL));
		}
	}
	const last = Date.parse(row.updated_at), first = Math.min(Date.parse(row.created_at ?? "") || last, last);
	return found.map((event, i) => ({ ...event, ts: new Date(i === 0 ? first : Math.max(first, last - (found.length - 1 - i))).toISOString(),
		session_id: row.parent_id || row.id, project: projectOf(cwd ?? undefined), cwd, machine: MACHINE, client: "zed" }));
}

/** The threads that changed since `since`, one at a time. Nothing when Zed was never used here. */
export function* zedRows(since: number, file = zedThreads()): Generator<ZedRow> {
	if (!existsSync(file)) return;
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		const ids = db.query("SELECT id, updated_at FROM threads").all() as { id: string; updated_at: string }[];
		for (const { id } of ids.filter((t) => !(Date.parse(t.updated_at) < since))) {
			const row = db.query("SELECT * FROM threads WHERE id = ?").get(id) as ZedRow | null;
			if (row) yield row;
		}
	} finally { db.close(); }
}

/** When Zed last wrote its threads, or null. */
export function zedChanged(file = zedThreads()): number | null {
	const times = [file, `${file}-wal`].map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0);
	return Math.max(...times) || null;
}
