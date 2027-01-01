/**
 * Reads the data exports of ChatGPT, Claude (claude.ai), the Gemini app, Grok and DeepSeek, so that chats outside the coding
 * tools are found too. ChatGPT, Claude and DeepSeek hold their chats in conversations.json. ChatGPT splits a long one into
 * conversations-000.json and so on. Grok has prod-grok-backend.json, and Google Takeout MyActivity.json, both some folders deep.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { clip, MAX_PROMPT, MAX_OTHER_TOOL, MAX_REPLY, type XmEvent } from "../client/events";

/** "gemini" is Gemini CLI. */
export type Source = "chatgpt" | "claude-ai" | "deepseek" | "gemini-app" | "grok";
export interface Chats { source: Source; conversations: number; events: XmEvent[] }

const NAME = /^(?:conversations(?:-\d+)?|prod-grok-backend|MyActivity)\.json$/;
const TAKEOUT_PAGE = /^MyActivity\.html$/;
export const APPS = "ChatGPT, Claude, the Gemini app, Grok or DeepSeek";
/** A chat has no machine of the user. */
const MACHINE = "web";

type Json = Record<string, any>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** Whether this is a folder, a zip file, a JSON list or the object of Grok. A memory file is none of them. */
export async function isChatExport(file: string): Promise<boolean> {
	if (statSync(file).isDirectory()) return true;
	const start = await Bun.file(file).slice(0, 64).bytes();
	return (start[0] === 0x50 && start[1] === 0x4b) || /^\s*(?:\[|\{\s*"conversations"\s*:)/.test(new TextDecoder().decode(start)) || basename(file) === "prod-grok-backend.json";
}

/** Whether a folder has a file that is named as in the export of an AI app. */
export const hasChats = (folder: string) => (readdirSync(folder, { recursive: true }) as string[]).some((n) => NAME.test(basename(n)) || TAKEOUT_PAGE.test(basename(n)));

interface Seen { /** Google Takeout gives web pages unless JSON is chosen. */ page?: boolean }

/** The files of a zip whose name fits, read one at a time: an export can hold gigabytes of pictures beside them. */
async function* zipped(file: string, seen: Seen): AsyncGenerator<[string, () => Promise<string>]> {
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
		if (TAKEOUT_PAGE.test(basename(name))) seen.page = true;
		if (!NAME.test(basename(name))) continue;
		if (packed === 0xffffffff || offset === 0xffffffff) throw tooLarge();
		if (method !== 0 && method !== 8) throw new Error(`${name} is packed in a way that cannot be read. Unpack the zip file, and import the folder`);
		yield [name, async () => {
			const head = await read(offset, 30), data = await read(offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
			return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
		}];
	}
}

async function* filesOf(path: string, seen: Seen): AsyncGenerator<[string, () => Promise<string>]> {
	if (statSync(path).isDirectory()) {
		const names = (readdirSync(path, { recursive: true }) as string[]).sort();
		seen.page = names.some((n) => TAKEOUT_PAGE.test(basename(n)));
		for (const name of names.filter((n) => NAME.test(basename(n)))) yield [name, () => Bun.file(join(path, name)).text()];
	} else if ((await Bun.file(path).slice(0, 2).text()) === "PK") yield* zipped(path, seen);
	else yield [basename(path), () => Bun.file(path).text()];
}

/** Seconds since 1970, an ISO time, or a time as MongoDB exports it. */
function timeOf(v: unknown): number {
	if (typeof v === "number") return v * 1000;
	if (typeof v === "string") return Date.parse(v);
	const date = isObject(v) ? v.$date : undefined;
	return isObject(date) ? Number(date.$numberLong) : typeof date === "number" ? date : timeOf(date ?? "");
}

interface Turn { id: string; ts: number; kind: XmEvent["kind"]; tool?: string; text: string }

/** The way to the newest message, for an export that keeps every version of an edited chat and does not say which one is shown. */
function newestPath<T extends { id: string; parent: unknown; ts: number }>(nodes: T[]): T[] {
	const byId = new Map(nodes.map((n) => [n.id, n])), path: T[] = [], seen = new Set<T>();
	for (let at = nodes.toSorted((a, b) => (a.ts || 0) - (b.ts || 0)).at(-1); at && !seen.has(at); at = byId.get(String(at.parent))) { seen.add(at); path.unshift(at); }
	return path;
}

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

/** Who speaks is in the type of each part. */
function deepseekTurns(chat: Json): Turn[] {
	const nodes = Object.entries(isObject(chat.mapping) ? chat.mapping : {}).filter(([, n]) => isObject(n?.message))
		.map(([id, n]) => ({ id, parent: n.parent, ts: timeOf(n.message.inserted_at), parts: list(n.message.fragments) }));
	return newestPath(nodes).flatMap(({ id, ts, parts }) => (["prompt", "reply"] as const).map((kind): Turn => ({ id: kind === "prompt" ? `${id}:0` : id, ts, kind,
		text: parts.filter((p) => p.type === (kind === "prompt" ? "REQUEST" : "RESPONSE") && typeof p.content === "string").map((p) => p.content).join("\n").trim() })));
}

function grokTurns(responses: Json[]): Turn[] {
	const idOf = (v: unknown) => (isObject(v) ? v.$oid : v);
	const all = responses.map((r, i) => ({ id: String(idOf(r._id) ?? i), parent: idOf(r.parent_response_id), ts: timeOf(r.create_time), r }));
	const ids = new Set<unknown>(all.map((a) => a.id)), linked = all.some((a) => ids.has(a.parent));
	return (linked ? newestPath(all) : all).map(({ id, ts, r }) => ({ id, ts, kind: String(r.sender).toLowerCase() === "human" ? "prompt" : "reply",
		text: typeof r.message === "string" ? r.message.replace(/<grok:render\b[\s\S]*?<\/grok:render>/g, "").trim() : "" }));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function textOfHtml(html: string): string {
	return html.replace(/<li\b[^>]*>/gi, "- ").replace(/<(?:br|\/(?:p|li|h[1-6]|tr|pre|div))\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
		.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, dec, hex, name) => {
			const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : 0;
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ENTITIES[name?.toLowerCase()] ?? all;
		}).replace(/\n{3,}/g, "\n\n").trim();
}

/** What Takeout puts before a prompt, in English, and with a colon in other languages. */
const PROMPTED = /^(?:Prompted\s+|(?:\p{L}+\s)?Prompt(?:\s\p{L}+)?\s?:\s+)/u;
const GEMINI = /\b(?:Gemini|Bard)\b/;

/** My Activity has one record per prompt, with the answer and one time for both: the answer gets the next millisecond. The chat it belongs to is known only where the record links to it. */
function geminiChats(records: Json[]): Chat[] {
	const chats = new Map<string, Turn[]>();
	for (const r of records) {
		const ts = timeOf(r.time), title = typeof r.title === "string" ? r.title : "";
		const answer = textOfHtml(list(r.safeHtmlItem).map((h) => (typeof h.html === "string" ? h.html : "")).join("\n"));
		if (Number.isNaN(ts) || !(PROMPTED.test(title) || answer)) continue; // "Cleared", "Gave feedback" and the like
		const link = [r.titleUrl, ...list(r.details).map((d) => d.url)].map((url) => String(url).match(/gemini\.google\.com\/app\/(?:c\/)?(\w+)/)?.[1]).find(Boolean);
		const id = link ?? `gemini-${ts}`;
		chats.set(id, [...chats.get(id) ?? [], { id: `${ts}:0`, ts, kind: "prompt", text: title.replace(PROMPTED, "").trim() }, { id: String(ts), ts: ts + 1, kind: "reply", text: answer }]);
	}
	return [...chats].map(([id, turns]) => ({ id, start: undefined, turns: turns.sort((a, b) => a.ts - b.ts) }));
}

interface Chat { id: unknown; start: unknown; turns: Turn[] }

/** Which app this file is from, and its chats. Null for the activity of another Google product. */
function chatsOf(name: string, data: unknown): { source: Source; chats: Chat[] } | null {
	const from = (source: Source, chats: Json[], turns: (chat: Json) => Turn[]) => ({ source, chats: chats.map((c) => ({ id: c.conversation_id ?? c.id ?? c.uuid, start: c.create_time ?? c.created_at ?? c.inserted_at, turns: turns(c) })) });
	if (isObject(data) && Array.isArray(data.conversations)) {
		return { source: "grok", chats: list(data.conversations).map((c) => ({ id: c.conversation?.id, start: c.conversation?.create_time, turns: grokTurns(list(c.responses).map((r) => r.response).filter(isObject)) })) };
	}
	if (!Array.isArray(data)) throw new Error(`${name} is not a list of chats`);
	const all = list(data);
	if (all.some((c) => isObject(c.mapping))) return all.some((c) => c.inserted_at !== undefined) ? from("deepseek", all, deepseekTurns) : from("chatgpt", all, chatgptTurns);
	if (all.some((c) => Array.isArray(c.chat_messages))) return from("claude-ai", all, claudeTurns);
	if (all.some((c) => typeof c.header === "string" && typeof c.time === "string")) {
		const records = all.filter((c) => [c.header, ...(Array.isArray(c.products) ? c.products : [])].some((p) => GEMINI.test(String(p))));
		return records.length > 0 ? { source: "gemini-app", chats: geminiChats(records) } : null;
	}
	throw new Error(`${name} is not from ${APPS}`);
}

const LIMIT = { prompt: MAX_PROMPT, reply: MAX_REPLY, tool: MAX_OTHER_TOOL };

/** One chat -> its events. A new export of the same chat gives the same ids, so only its new turns are added. */
function chatEvents({ id: session_id, start, turns }: Chat, source: Source, project: string): XmEvent[] {
	if (typeof session_id !== "string" || !session_id) return [];
	// A turn without a time gets that of the one before it. None is earlier than the one before it, so their order stays.
	let last = timeOf(start) || 0;
	// The Gemini app's ids are times: an older export of the same record has no link to its chat.
	return turns.filter((t) => t.text !== "").flatMap(({ id, ts, kind, tool, text }) => {
		if (ts > last) last = ts;
		return last === 0 ? [] : [{ uuid: `${source}:${source === "gemini-app" ? "" : `${session_id}:`}${id}`, session_id, ts: new Date(last).toISOString(), kind, tool: tool ?? null, text: clip(text, LIMIT[kind]), project, cwd: null, machine: MACHINE, client: source }];
	});
}

/** The chats of each file of an export. */
export async function* readChats(path: string, project?: string): AsyncGenerator<Chats> {
	if (!existsSync(path)) throw new Error("there is no such file or folder");
	const seen: Seen = {};
	let found = false;
	for await (const [name, read] of filesOf(path, seen)) {
		let data: unknown;
		try { data = JSON.parse(await read()); } catch { throw new Error(`${name} is not valid JSON`); }
		if (Array.isArray(data) && data.length === 0) { found = true; continue; }
		const file = chatsOf(name, data);
		if (file === null) continue;
		found = true;
		const { source } = file, each = file.chats.map((chat) => chatEvents(chat, source, project ?? source)).filter((events) => events.length > 0);
		yield { source, conversations: each.length, events: each.flat() };
	}
	if (!found && seen.page) throw new Error("Google Takeout gave web pages. Ask for the export again, and choose JSON as the format of My Activity");
	if (!found) throw new Error(`it holds no chats of ${APPS}`);
}
