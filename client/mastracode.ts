/** Reads the chats of Mastra Code: one database for its terminal interface, its one-off runs and editors. */
import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TokenCount } from "../server/event";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { mastracodeCount } from "./tokens";

export const mastracodeDir = () => join(homedir(), ".mastracode");
export const mastracodePlugins = () => join(mastracodeDir(), "plugins", "plugins.json");
export const mastracodePlugin = () => join(mastracodeDir(), "plugins", "extra-memory", "index.ts");
const dataDir = () => process.env.MASTRA_APP_DATA_DIR
	|| join(process.platform === "darwin" ? join(homedir(), "Library", "Application Support") : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "mastracode");
export const mastracodeDb = () => process.env.MASTRA_DB_PATH || join(dataDir(), "mastra.db");
export const isMastracodeFile = (path: string) => /[\\/]mastra\.db$/.test(path) || path === process.env.MASTRA_DB_PATH;

/** The database, when it changed since then. */
export function mastracodeFiles(since: number): string[] {
	const file = mastracodeDb();
	return existsSync(file) && [file, `${file}-wal`].some((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since) ? [file] : [];
}

interface Thread { id: string; changed: string; metadata: { tokenUsage?: unknown; currentModelId?: unknown; projectPath?: unknown; forkedSubagent?: boolean; parentThreadId?: string; clone?: { clonedAt?: string; sourceThreadId?: string }; __mastra_thread_branch?: { parentThreadId?: string } } }
interface Row { id: string; thread_id: string; role: string; type: string; content: string; at: string }
interface Part { type?: string; text?: unknown; createdAt?: number; toolInvocation?: { toolName?: string; args?: unknown } }

function eventsOf(row: Row, thread: Thread, top: Thread, since: number): XmEvent[] {
	const typed = row.role === "user" || (row.role === "signal" && row.type === "user");
	if (!typed && row.role !== "assistant") return []; // reminders and results that Mastra Code adds by itself
	const sub = thread !== top, cwd = typeof top.metadata.projectPath === "string" ? top.metadata.projectPath : null;
	const body = JSON.parse(row.content) as { parts?: Part[] };
	let at = Date.parse(row.at);
	// One message holds a whole answer and grows with each step of it.
	return (body.parts ?? []).flatMap((part, n): XmEvent[] => {
		at = Math.max(at, part.createdAt ?? 0);
		if (at < since) return [];
		const event = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{ uuid: `mastracode:${row.id}:${n}`, session_id: top.id, ts: new Date(at).toISOString(), kind, tool, text,
			project: projectOf(cwd), cwd, machine: MACHINE, client: "mastracode" }];
		const text = part.type === "text" && typeof part.text === "string" ? part.text.trim() : "", call = part.type === "tool-invocation" ? part.toolInvocation : undefined;
		if (call) return event("tool", call.toolName ?? "unknown", clip(JSON.stringify(call.args ?? {}), MAX_TOOL));
		if (!text) return [];
		return sub ? event("tool", "subagent", clip(text, MAX_REPLY)) : typed ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY));
	});
}

const DAY_MS = 86_400_000;
/** What is new since then, oldest first. */
export function mastracodeMessages(file: string, since: number): { events: XmEvent[]; counts: TokenCount[]; newest: number } {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		if (!db.query("SELECT 1 FROM sqlite_master WHERE name = 'mastra_messages'").get()) return { events: [], counts: [], newest: 0 };
		const threads = new Map((db.query("SELECT id, updatedAt AS changed, json(metadata) AS metadata FROM mastra_threads").all() as { id: string; changed: string; metadata: string | null }[])
			.map(({ id, changed, metadata }) => [id, { id, changed, metadata: (JSON.parse(metadata ?? "{}") ?? {}) as Thread["metadata"] }]));
		/** The chat that a person sees. */
		const topOf = (thread: Thread): Thread => {
			for (let n = 0; thread.metadata.forkedSubagent && n < 20; n++) thread = threads.get(thread.metadata.parentThreadId ?? "") ?? { ...thread, metadata: {} };
			return thread;
		};
		// A chat that was copied or branched off can name no folder of its own.
		const sourceOf = ({ metadata: { clone, __mastra_thread_branch: branch } }: Thread) => threads.get(clone?.sourceThreadId ?? branch?.parentThreadId ?? "");
		for (const thread of threads.values()) for (let from = sourceOf(thread), n = 0; !thread.metadata.projectPath && from && n < 20; from = sourceOf(from), n++) thread.metadata.projectPath = from.metadata.projectPath;
		const rows = db.query("SELECT id, thread_id, role, type, content, createdAt AS at FROM mastra_messages WHERE createdAt >= ? ORDER BY createdAt").all(new Date(Math.max(0, since - DAY_MS)).toISOString()) as Row[];
		const events: XmEvent[] = [];
		for (const row of rows) {
			const thread = threads.get(row.thread_id);
			// A copied chat, also one for a subagent, begins with the messages of the other.
			if (!thread || Date.parse(row.at) <= Date.parse(thread.metadata.clone?.clonedAt ?? "")) continue;
			try { events.push(...eventsOf(row, thread, topOf(thread), since)); } catch { /* one damaged message leaves the others */ }
		}
		// A copied chat begins to count anew.
		const counts = [...threads.values()].filter((t) => Date.parse(t.changed) >= since).flatMap((t) => {
			const count = mastracodeCount({ id: `mastracode:${t.id}`, at: Date.parse(t.changed), model: t.metadata.currentModelId }, t.metadata.tokenUsage);
			return count ? [{ ...count, session_id: topOf(t).id }] : [];
		});
		return { events, counts, newest: events.reduce((newest, e) => Math.max(newest, Date.parse(e.ts)), 0) };
	} finally { db.close(); }
}
