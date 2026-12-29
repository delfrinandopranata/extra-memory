/**
 * Reads the data export of ChatGPT and of Claude (claude.ai), so that chats outside the coding tools are found too.
 * Both hold their chats in conversations.json. ChatGPT splits a long one into conversations-000.json and so on.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { clip, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "../client/events";

export type Source = "chatgpt" | "claude-ai";
export interface Chats { source: Source; conversations: number; events: XmEvent[] }

const NAME = /^conversations(-\d+)?\.json$/;
/** A chat has no machine of the user. */
const MACHINE = "web";

type Json = Record<string, any>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** Whether this is a folder, a zip file or a JSON list. A memory file is none of them. */
export async function isChatExport(file: string): Promise<boolean> {
	if (statSync(file).isDirectory()) return true;
	const start = await Bun.file(file).slice(0, 64).bytes();
	return (start[0] === 0x50 && start[1] === 0x4b) || new TextDecoder().decode(start).trimStart().startsWith("[");
}

/** The files of a zip whose name fits, read one at a time: an export can hold gigabytes of pictures beside them. */
async function* zipped(file: string): AsyncGenerator<[string, () => Promise<string>]> {
	const zip = Bun.file(file), read = async (from: number, length: number) => Buffer.from(await zip.slice(from, from + length).arrayBuffer());
	const tail = await read(Math.max(0, zip.size - 65_557), 65_557), end = tail.toString("latin1").lastIndexOf("PK\x05\x06");
	if (end < 0) throw new Error("the zip file is not complete");
	const size = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
	const tooLarge = () => new Error("the zip file is too large to read. Unpack it, and import the folder");
	if (size === 0xffffffff || start === 0xffffffff) throw tooLarge();
	const directory = await read(start, size);
	for (let at = 0; at + 46 <= directory.length && directory.readUInt32LE(at) === 0x02014b50;) {
		const method = directory.readUInt16LE(at + 10), packed = directory.readUInt32LE(at + 20), offset = directory.readUInt32LE(at + 42);
		const nameLength = directory.readUInt16LE(at + 28), name = directory.toString("utf8", at + 46, at + 46 + nameLength);
		at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
		if (!NAME.test(basename(name))) continue;
		if (packed === 0xffffffff || offset === 0xffffffff) throw tooLarge();
		if (method !== 0 && method !== 8) throw new Error(`${name} is packed in a way that cannot be read. Unpack the zip file, and import the folder`);
		yield [name, async () => {
			const head = await read(offset, 30), data = await read(offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
			return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
		}];
	}
}

async function* filesOf(path: string): AsyncGenerator<[string, () => Promise<string>]> {
	if (statSync(path).isDirectory()) {
		for (const name of readdirSync(path).filter((n) => NAME.test(n)).sort()) yield [name, () => Bun.file(join(path, name)).text()];
	} else if ((await Bun.file(path).slice(0, 2).text()) === "PK") yield* zipped(path);
	else yield [basename(path), () => Bun.file(path).text()];
}

/** Seconds since 1970, or an ISO time. */
const timeOf = (v: unknown): number => (typeof v === "number" ? v * 1000 : typeof v === "string" ? Date.parse(v) : Number.NaN);

interface Turn { id: string; ts: number; kind: XmEvent["kind"]; tool?: string; text: string }

/** Only the answers that the chat shows: an edited prompt leaves its old branch in the file. */
function chatgptTurns(chat: Json): Turn[] {
	const nodes: Json = isObject(chat.mapping) ? chat.mapping : {}, path: Json[] = [], seen = new Set<string>();
	for (let id = chat.current_node; typeof id === "string" && isObject(nodes[id]) && !seen.has(id); id = nodes[id].parent) { seen.add(id); path.unshift(nodes[id]); }
	return path.flatMap(({ id: node, message: m }): Turn[] => {
		const role = m?.author?.role, content = m?.content;
		if (!isObject(content) || (role !== "user" && role !== "assistant") || m.metadata?.is_visually_hidden_from_conversation) return [];
		if (!["text", "multimodal_text", "code"].includes(content.content_type)) return []; // thoughts and the like
		const parts = Array.isArray(content.parts) ? content.parts.map((p: unknown) => (typeof p === "string" ? p : isObject(p) && typeof p.text === "string" ? p.text : "")) : [content.text ?? ""];
		// Marks of sources and widgets, between characters that no font has.
		const text = parts.filter(Boolean).join("\n").replace(/\uE200[^\uE201]*\uE201/g, "").trim();
		const turn = { id: String(m.id ?? node), ts: timeOf(m.create_time), text };
		if (role === "user") return [{ ...turn, kind: "prompt" }];
		return [m.recipient && m.recipient !== "all" ? { ...turn, kind: "tool", tool: String(m.recipient) } : { ...turn, kind: "reply" }];
	});
}

function claudeTurns(chat: Json): Turn[] {
	return list(chat.chat_messages).flatMap((m, i): Turn[] => {
		const id = String(m.uuid ?? i), ts = timeOf(m.created_at), blocks = list(m.content);
		const text = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n") || (typeof m.text === "string" && !blocks.some((b) => b.type !== "text") ? m.text : "");
		if (m.sender === "human") return [{ id, ts, kind: "prompt", text: text.trim() }];
		return [...blocks.filter((b) => b.type === "tool_use").map((b, n): Turn => ({ id: `${id}:${n}`, ts, kind: "tool", tool: String(b.name ?? "unknown"), text: JSON.stringify(b.input ?? {}) })),
			{ id, ts, kind: "reply", text: text.trim() }];
	});
}

const LIMIT = { prompt: MAX_PROMPT, reply: MAX_REPLY, tool: MAX_TOOL };

/** One chat -> its events. A new export of the same chat gives the same ids, so only its new turns are added. */
export function chatEvents(chat: Json, source: Source, project: string): XmEvent[] {
	const session_id = chat.conversation_id ?? chat.id ?? chat.uuid;
	if (typeof session_id !== "string" || !session_id) return [];
	const turns = source === "chatgpt" ? chatgptTurns(chat) : claudeTurns(chat);
	// A turn without a time gets that of the one before it. None is earlier than the one before it, so their order stays.
	let last = timeOf(chat.create_time ?? chat.created_at) || 0;
	return turns.filter((t) => t.text !== "").flatMap(({ id, ts, kind, tool, text }) => {
		if (ts > last) last = ts;
		return last === 0 ? [] : [{ uuid: `${source}:${session_id}:${id}`, session_id, ts: new Date(last).toISOString(), kind, tool: tool ?? null, text: clip(text, LIMIT[kind]), project, cwd: null, machine: MACHINE, client: source }];
	});
}

/** The chats of each file of an export. */
export async function* readChats(path: string, project?: string): AsyncGenerator<Chats> {
	if (!existsSync(path)) throw new Error("there is no such file or folder");
	let found = false;
	for await (const [name, read] of filesOf(path)) {
		let chats: unknown;
		try { chats = JSON.parse(await read()); } catch { throw new Error(`${name} is not valid JSON`); }
		if (!Array.isArray(chats)) throw new Error(`${name} is not a list of chats`);
		found = true;
		if (chats.length === 0) continue;
		const source = chats.some((c) => isObject(c?.mapping)) ? "chatgpt" : chats.some((c) => Array.isArray(c?.chat_messages)) ? "claude-ai" : null;
		if (source === null) throw new Error(`${name} is not from ChatGPT or Claude`);
		const each = list(chats).map((chat) => chatEvents(chat, source, project ?? source)).filter((events) => events.length > 0);
		yield { source, conversations: each.length, events: each.flat() };
	}
	if (!found) throw new Error("it holds no conversations.json, so it is not an export of ChatGPT or Claude");
}
