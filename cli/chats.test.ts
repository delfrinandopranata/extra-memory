import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { readChats } from "./chats";
import { importFrom } from "./files";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-chats-")); });
afterAll(async () => { await rm(dir, { recursive: true }); });

const node = (id: string, parent: string | null, role: string, text: string, more = {}) => ({ id, parent, children: [], message: { id, author: { role }, create_time: 1_767_225_600 + Number(id.slice(1)), content: { content_type: "text", parts: [text] }, recipient: "all", metadata: {}, ...more } });
const CHATGPT = [{ title: "Cake", conversation_id: "chat-1", create_time: 1_767_225_600.5, current_node: "m9", mapping: Object.fromEntries([
	{ id: "root", parent: null, message: null },
	node("m1", "root", "system", "you are"), node("m2", "m1", "user", "hidden", { metadata: { is_visually_hidden_from_conversation: true } }),
	node("m3", "m2", "user", "How long does a cake bake?"),
	node("m4", "m3", "assistant", "an answer to the old branch"),
	node("m5", "m3", "assistant", "", { content: { content_type: "thoughts", thoughts: [] } }),
	node("m6", "m5", "assistant", "", { recipient: "web", content: { content_type: "code", text: "search('cake')" } }),
	node("m7", "m6", "tool", "results"),
	node("m8", "m7", "assistant", "An hour. \uE200cite\uE202turn0\uE201", { create_time: null }),
	node("m9", "m8", "user", "", { content: { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer" }, "And this one?"] } }),
].map((n) => [n.id, n])) }];
const CLAUDE = [
	{ uuid: "talk-1", name: "", created_at: "2026-02-01T10:00:00.123456Z", chat_messages: [
		{ uuid: "a", sender: "human", text: "Name a tea", created_at: "2026-02-01T10:00:00Z", content: [{ type: "text", text: "Name a tea" }] },
		{ uuid: "b", sender: "assistant", text: "Assam", created_at: "2026-02-01T10:00:05Z", content: [{ type: "thinking", thinking: "hm" }, { type: "tool_use", name: "lookup", input: { q: "tea" } }, { type: "text", text: "Assam" }] },
		{ uuid: "c", sender: "human", text: "Another", created_at: "2026-02-01T10:01:00Z" }] },
	{ uuid: "empty", name: "", created_at: "2026-02-01T10:00:00Z", chat_messages: [] }];

/** A zip file with a picture before the chats, and both ways of packing. */
function zip(files: [string, string, boolean][]): Buffer {
	const locals: Buffer[] = [], entries: Buffer[] = [];
	let offset = 0;
	for (const [name, text, packed] of files) {
		const data = packed ? deflateRawSync(text) : Buffer.from(text), local = Buffer.alloc(30), entry = Buffer.alloc(46);
		local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(4, 28); // an extra field that only this head has
		entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
		locals.push(local, Buffer.from(name), Buffer.alloc(4), data); entries.push(entry, Buffer.from(name));
		offset += 34 + name.length + data.length;
	}
	const directory = Buffer.concat(entries), end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}
const read = async (path: string, project?: string) => (await Array.fromAsync(readChats(path, project))).flatMap((c) => c.events);

test("a ChatGPT chat gives what it shows: no hidden, system or replaced messages", async () => {
	const file = join(dir, "conversations.json");
	await Bun.write(file, JSON.stringify(CHATGPT));
	const events = await read(file);
	expect(events.map((e) => [e.kind, e.tool, e.text])).toEqual([["prompt", null, "How long does a cake bake?"], ["tool", "web", "search('cake')"], ["reply", null, "An hour."], ["prompt", null, "And this one?"]]);
	expect(events[0]).toMatchObject({ uuid: "chatgpt:chat-1:m3", session_id: "chat-1", ts: "2026-01-01T00:00:03.000Z", project: "chatgpt", client: "chatgpt", machine: "web" });
	expect(events[2].ts).toBe(events[1].ts); // it has no time of its own
});
test("a Claude chat gives prompts, replies and tool calls, without thinking", async () => {
	const file = join(dir, "claude.json");
	await Bun.write(file, JSON.stringify(CLAUDE));
	expect((await read(file, "ideas")).map((e) => [e.uuid, e.kind, e.text, e.project])).toEqual([
		["claude-ai:talk-1:a", "prompt", "Name a tea", "ideas"], ["claude-ai:talk-1:b:0", "tool", '{"q":"tea"}', "ideas"],
		["claude-ai:talk-1:b", "reply", "Assam", "ideas"], ["claude-ai:talk-1:c", "prompt", "Another", "ideas"]]);
});
test("a zip file and an unpacked folder give the same, also when the chats are in several files", async () => {
	const [a, b] = [JSON.stringify(CHATGPT), JSON.stringify([{ ...CHATGPT[0], conversation_id: "chat-2" }])], folder = join(dir, "unpacked");
	await mkdir(folder);
	await Promise.all([Bun.write(join(folder, "conversations-000.json"), a), Bun.write(join(folder, "conversations-001.json"), b), Bun.write(join(folder, "shared_conversations.json"), "[]")]);
	const file = join(dir, "export.zip");
	await Bun.write(file, zip([["picture.png", "PK\x01\x02 not a chat", false], ["conversations-000.json", a, true], ["x/conversations-001.json", b, false], ["user.json", "{}", true]]));
	const events = await read(file);
	expect(events).toHaveLength(8);
	expect(await read(folder)).toEqual(events);
});
test("a file that is not such an export says what is wrong", async () => {
	const file = join(dir, "wrong");
	for (const [content, message] of [["[{}]", "not from ChatGPT or Claude"], ["[1", "not valid JSON"], [zip([["user.json", "{}", true]]), "holds no conversations.json"], ["PK\x03\x04 cut", "not complete"]] as const) {
		await Bun.write(file, content);
		await expect(read(file)).rejects.toThrow(message);
	}
});
test("import sends the chats, and nothing in a dry run or with a mistake in a later file", async () => {
	const sent: any[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { const { events } = await request.json() as any; sent.push(...events); return Response.json({ inserted: events.length - 1 }); } });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, folder = join(dir, "import");
	await mkdir(folder);
	await Bun.write(join(folder, "conversations-000.json"), JSON.stringify(CHATGPT));
	try {
		expect((await importFrom(config, folder, undefined, true)).text).toContain("holds 1 chats with 4 prompts, replies and tool calls. Nothing was imported.");
		expect(sent).toHaveLength(0);
		const { data, text } = await importFrom(config, folder, undefined, false, "ideas");
		expect(data).toMatchObject({ sources: ["chatgpt"], conversations: 1, read: { events: 4 }, added: { events: 3 } });
		expect(text).toEndWith("--project ideas");
		expect(sent.map((e) => e.project)).toEqual(Array(4).fill("ideas"));
		await Bun.write(join(folder, "conversations-001.json"), "[");
		await expect(importFrom(config, folder)).rejects.toThrow("Nothing was imported");
		await expect(importFrom(config, folder, undefined, false, "*")).rejects.toThrow("one project");
		expect(sent).toHaveLength(4);
	} finally { await server.stop(true); }
});
