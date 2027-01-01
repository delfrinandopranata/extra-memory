/** Reads the chats of Deep Agents Code: one database, in which LangGraph keeps every step of a chat as MessagePack. */
import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { countsFor, type EventCount, langchainCount } from "./tokens";

export const deepagentsDir = () => process.env.DEEPAGENTS_HOME || join(homedir(), ".deepagents");
export const deepagentsDb = () => join(deepagentsDir(), ".state", "sessions.db");
export const isDeepagentsFile = (path: string) => /[\\/]\.state[\\/]sessions\.db$/.test(path);

/** The database, when it changed since then. */
export function deepagentsFiles(since: number): string[] {
	const file = deepagentsDb();
	return existsSync(file) && [file, `${file}-wal`].some((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since) ? [file] : [];
}

/** A Python object: its module, class and fields, in a MessagePack extension. */
class Extension { constructor(readonly code: number, readonly value: unknown) {} }

/** Reads one MessagePack value (https://github.com/msgpack/msgpack/blob/master/spec.md). */
export function unpack(bytes: Uint8Array): unknown {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = new TextDecoder();
	let at = 0;
	const take = (n: number) => { if (at + n > bytes.length) throw new Error("MessagePack ends too early"); at += n; return at - n; };
	const size = (width: 0 | 1 | 2) => { const i = take(1 << width); return width === 0 ? view.getUint8(i) : width === 1 ? view.getUint16(i) : view.getUint32(i); };
	const binary = (n: number) => { const i = take(n); return bytes.subarray(i, i + n); };
	const list = (n: number) => { const all: unknown[] = []; while (n-- > 0) all.push(next()); return all; };
	const map = (n: number) => { const all: Record<string, unknown> = Object.create(null); while (n-- > 0) { const key = String(next()); all[key] = next(); } return all; };
	const extension = (n: number) => { const code = view.getInt8(take(1)), body = binary(n); let value: unknown = body; try { value = unpack(body); } catch { /* not MessagePack inside */ } return new Extension(code, value); };
	function next(): unknown {
		const b = view.getUint8(take(1));
		if (b < 0x80) return b;
		if (b < 0x90) return map(b & 15);
		if (b < 0xa0) return list(b & 15);
		if (b < 0xc0) return text.decode(binary(b & 31));
		if (b >= 0xe0) return b - 256;
		if (b >= 0xd4 && b <= 0xd8) return extension(1 << (b - 0xd4));
		switch (b) {
			case 0xc0: return null;
			case 0xc2: return false;
			case 0xc3: return true;
			case 0xc4: case 0xc5: case 0xc6: return binary(size(b - 0xc4 as 0 | 1 | 2));
			case 0xc7: case 0xc8: case 0xc9: return extension(size(b - 0xc7 as 0 | 1 | 2));
			case 0xca: return view.getFloat32(take(4));
			case 0xcb: return view.getFloat64(take(8));
			case 0xcc: case 0xcd: case 0xce: return size(b - 0xcc as 0 | 1 | 2);
			case 0xcf: return Number(view.getBigUint64(take(8)));
			case 0xd0: return view.getInt8(take(1));
			case 0xd1: return view.getInt16(take(2));
			case 0xd2: return view.getInt32(take(4));
			case 0xd3: return Number(view.getBigInt64(take(8)));
			case 0xd9: case 0xda: case 0xdb: return text.decode(binary(size(b - 0xd9 as 0 | 1 | 2)));
			case 0xdc: case 0xdd: return list(size(b - 0xdb as 1 | 2));
			case 0xde: case 0xdf: return map(size(b - 0xdd as 1 | 2));
			default: throw new Error(`no MessagePack: byte ${b}`);
		}
	}
	return next();
}

interface Message { id?: unknown; content?: unknown; additional_kwargs?: { lc_source?: unknown }; tool_calls?: { name?: unknown; args?: unknown }[]; usage_metadata?: unknown; response_metadata?: { model_name?: unknown } }
/** The messages in a value, each with its class. */
function messagesIn(value: unknown): [type: string, message: Message][] {
	if (Array.isArray(value)) return value.flatMap(messagesIn);
	if (!(value instanceof Extension) || !Array.isArray(value.value)) return [];
	const [, type, message] = value.value as unknown[];
	return typeof type === "string" && typeof message === "object" && message !== null && !Array.isArray(message) ? [[type, message as Message]] : [];
}
const textOf = (content: unknown): string => (typeof content === "string" ? content
	: Array.isArray(content) ? content.map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "")).filter(Boolean).join("\n") : "").trim();

// A step is named with a UUID of version 6, which begins with its time in units of 100 ns since 1582.
const UNITS = 10_000n, SINCE_1582 = 0x01b21dd213814000n;
const timeOf = (id: string) => Number((BigInt(`0x${id.slice(0, 8)}${id.slice(9, 13)}${id.slice(15, 18)}`) - SINCE_1582) / UNITS);
export function stepAt(ms: number): string {
	const hex = (BigInt(Math.floor(ms)) * UNITS + SINCE_1582).toString(16).padStart(15, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-6${hex.slice(12)}`;
}

const DAY_MS = 86_400_000;
interface Row { thread: string; part: string; step: string; value: Uint8Array; next: string | null }

/** What is new since then, oldest first. */
export function deepagentsMessages(file: string, since: number): { events: XmEvent[]; newest: number } {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		if (!db.query("SELECT 1 FROM sqlite_master WHERE name = 'writes'").get()) return { events: [], newest: 0 };
		// A message is written during a step, and the next step begins when it is complete. A long answer can take its time.
		const rows = db.query(`SELECT thread_id AS thread, checkpoint_ns AS part, checkpoint_id AS step, value,
			(SELECT min(c.checkpoint_id) FROM checkpoints c WHERE c.thread_id = w.thread_id AND c.checkpoint_ns = w.checkpoint_ns AND c.checkpoint_id > w.checkpoint_id) AS next
			FROM writes w WHERE checkpoint_id >= ? AND channel = 'messages' AND type = 'msgpack' ORDER BY checkpoint_id, task_id, idx`).all(stepAt(Math.max(0, since - DAY_MS))) as Row[];
		const folder = db.query("SELECT CAST(metadata AS TEXT) AS metadata FROM checkpoints WHERE thread_id = ? AND checkpoint_ns = '' ORDER BY checkpoint_id DESC LIMIT 1"), folders = new Map<string, string | null>();
		const cwdOf = (thread: string) => {
			if (!folders.has(thread)) {
				let found: unknown;
				try { const m = JSON.parse((folder.get(thread) as { metadata: string } | null)?.metadata ?? "{}"); found = m.cwd ?? m.workspace?.cwd; } catch { /* then without a folder */ }
				folders.set(thread, typeof found === "string" && found ? found : null);
			}
			return folders.get(thread)!;
		};
		const events: XmEvent[] = [], seen = new Set<string>();
		for (const row of rows) {
			let found: ReturnType<typeof messagesIn>;
			try { found = messagesIn(unpack(row.value)); } catch { continue; } // one damaged message leaves the others
			let at = timeOf(row.next ?? row.step);
			if (!(at >= since)) continue;
			for (const [type, m] of found) {
				const typed = type === "HumanMessage", sub = row.part !== "";
				if (!typed && type !== "AIMessage" && type !== "AIMessageChunk") continue;
				// A subagent is told its task by the AI, and can begin with a copy of the chat. A source marks what the program says itself.
				if (typed && (sub || m.additional_kwargs?.lc_source)) continue;
				const id = typeof m.id === "string" ? m.id : `${row.thread}:${row.step}`, text = textOf(m.content), cwd = cwdOf(row.thread);
				if (seen.has(id) || (typed && text.startsWith("[SYSTEM]"))) continue;
				seen.add(id);
				const own: XmEvent[] = [], count: EventCount | null = typed ? null : langchainCount({ id: `deepagents:${id}`, at, model: m.response_metadata?.model_name }, m.usage_metadata);
				const add = (n: number, kind: XmEvent["kind"], tool: string | null, text: string) => own.push({ uuid: `deepagents:${id}:${n}`, session_id: row.thread, ts: new Date(at++).toISOString(), kind, tool, text,
					project: projectOf(cwd), cwd, machine: MACHINE, client: "deepagents" });
				if (text) add(0, typed ? "prompt" : sub ? "tool" : "reply", !typed && sub ? "subagent" : null, clip(text, typed ? MAX_PROMPT : MAX_REPLY));
				if (!typed) (m.tool_calls ?? []).forEach((call, n) => add(n + 1, "tool", typeof call.name === "string" ? call.name : "unknown", clip(JSON.stringify(call.args ?? {}), MAX_TOOL)));
				countsFor(own)(count);
				events.push(...own);
			}
		}
		events.sort((a, b) => a.ts.localeCompare(b.ts));
		return { events, newest: events.reduce((newest, e) => Math.max(newest, Date.parse(e.ts)), 0) };
	} finally { db.close(); }
}
