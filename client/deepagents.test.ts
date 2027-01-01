import { Database } from "bun:sqlite";
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deepagentsDb, deepagentsFiles, deepagentsMessages, isDeepagentsFile, stepAt, unpack } from "./deepagents";

/** Writes MessagePack, as far as these tests need it. */
function pack(value: unknown): number[] {
	if (value === null || value === undefined) return [0xc0];
	if (typeof value === "number") return [0xcd, value >> 8, value & 255];
	if (typeof value === "string") { const b = [...new TextEncoder().encode(value)]; return [0xda, b.length >> 8, b.length & 255, ...b]; }
	if (Array.isArray(value)) return [0x90 | value.length, ...value.flatMap(pack)];
	if (value instanceof Message) { const b = pack([`langchain_core.messages.${value.type}`, value.type, value.fields, "model_validate_json"]); return [0xc8, b.length >> 8, b.length & 255, 5, ...b]; }
	return [0x80 | Object.keys(value as object).length, ...Object.entries(value as object).flatMap(([k, v]) => [...pack(k), ...pack(v)])];
}
class Message { constructor(readonly type: string, readonly fields: object) {} }
const human = (id: string, content: unknown, source?: string) => new Message("HumanMessage", { id, content, additional_kwargs: source ? { lc_source: source } : {} });
const ai = (id: string, content: unknown, ...calls: [name: string, args: object][]) => new Message("AIMessage", { id, content, tool_calls: calls.map(([name, args]) => ({ name, args })) });

const START = Date.parse("2026-12-01T10:00:00Z"), at = (second: number) => stepAt(START + second * 1000);
let dir = "", file: string;
const step = (thread: string, second: number, value?: unknown, part = "", metadata: object = { cwd: "/w/shop" }) => {
	const db = new Database(file);
	db.query("INSERT INTO checkpoints VALUES (?, ?, ?, ?)").run(thread, part, at(second), new TextEncoder().encode(JSON.stringify(metadata)));
	if (value !== undefined) db.query("INSERT INTO writes VALUES (?, ?, ?, 't', 0, 'messages', 'msgpack', ?)").run(thread, part, at(second), value instanceof Uint8Array ? value : new Uint8Array(pack(value)));
	db.close();
};
const said = (since = 0) => deepagentsMessages(file, since).events.map((e) => [e.session_id, e.kind, e.tool, e.text]);

const clean = () => (dir ? rm(dir, { recursive: true, force: true }) : undefined), home = process.env.DEEPAGENTS_HOME;
beforeEach(async () => {
	await clean();
	process.env.DEEPAGENTS_HOME = dir = await mkdtemp(join(tmpdir(), "xm-deepagents-"));
	file = deepagentsDb();
	await Bun.write(file, "");
	const db = new Database(file);
	db.run("CREATE TABLE checkpoints (thread_id TEXT, checkpoint_ns TEXT, checkpoint_id TEXT, metadata BLOB)");
	db.run("CREATE TABLE writes (thread_id TEXT, checkpoint_ns TEXT, checkpoint_id TEXT, task_id TEXT, idx INTEGER, channel TEXT, type TEXT, value BLOB)");
	db.close();
});
afterAll(async () => { if (home === undefined) delete process.env.DEEPAGENTS_HOME; else process.env.DEEPAGENTS_HOME = home; await clean(); });

test("prompts, replies and tool calls of a chat, at the time when they were complete", () => {
	step("a", 0, [new Message("SystemMessage", { id: "s", content: "past work" }), human("h1", "fix the parser")]);
	step("a", 1, [ai("m1", "I look.", ["execute", { command: "ls" }], ["read_file", { file_path: "a" }])]);
	step("a", 60, [new Message("ToolMessage", { id: "t1", content: "secret" })]);
	step("a", 61, ai("m2", [{ type: "reasoning", reasoning: "hm" }, { type: "text", text: "Done." }]));
	step("a", 62, [human("h2", "the goal is set", "goal_state"), human("h3", "[SYSTEM] Task interrupted by user.")]);
	step("a", 63);
	expect(said()).toEqual([["a", "prompt", null, "fix the parser"], ["a", "reply", null, "I look."], ["a", "tool", "execute", '{"command":"ls"}'], ["a", "tool", "read_file", '{"file_path":"a"}'], ["a", "reply", null, "Done."]]);
	const { events, newest } = deepagentsMessages(file, 0);
	expect(events[1]).toMatchObject({ uuid: "deepagents:m1:0", ts: "2026-12-01T10:01:00.000Z", project: "shop", cwd: "/w/shop", client: "deepagents" });
	expect(newest).toBe(START + 62_000);
	// The answer began before this time and was complete after it.
	expect(said(START + 30_000)[0]).toEqual(["a", "reply", null, "I look."]);
	expect(said(START + 62_000)).toEqual([["a", "reply", null, "Done."]]);
	expect([isDeepagentsFile(file), deepagentsFiles(0), deepagentsFiles(Date.now() + 60_000)]).toEqual([true, [file], []]);
});
test("an answer has its tokens, with what the cache gave and took apart", () => {
	const usage = { input_tokens: 105, output_tokens: 7, total_tokens: 112, input_token_details: { cache_read: 60, cache_creation: 5 } };
	step("a", 0, [human("h1", "fix it")]);
	step("a", 1, [new Message("AIMessage", { id: "m1", content: "I look.", tool_calls: [{ name: "ls", args: {} }], usage_metadata: usage, response_metadata: { model_name: "m" } })]);
	step("a", 2); step("a", 3, [ai("m2", "Done.")]);
	expect(deepagentsMessages(file, 0).events.map((e) => e.tokens)).toEqual([undefined, undefined, [{ uuid: "deepagents:m1", ts: new Date(START + 2000).toISOString(), model: "m", input: 40, output: 7, cache_read: 60, cache_write: 5 }], undefined]);
});
test("the work of a subagent belongs to its chat, without its copy of the chat", () => {
	step("a", 0, [human("h1", "ask the helper")], "", { workspace: { cwd: "/w/shop" } });
	step("a", 1, [ai("m1", "I ask.", ["task", { description: "count" }])], "", { workspace: { cwd: "/w/shop" } });
	step("a", 2);
	step("a", 2, [human("h1", "ask the helper"), ai("m1", "I ask."), human("h2", "count")], "tools:1", {});
	step("a", 3, [ai("m2", "12 lines", ["ls", {}])], "tools:1", {});
	step("a", 4, [ai("m3", "There are 12.")], "", { workspace: { cwd: "/w/shop" } });
	step("a", 5, undefined, "", { cwd: "/w/shop" });
	expect(said()).toEqual([["a", "prompt", null, "ask the helper"], ["a", "reply", null, "I ask."], ["a", "tool", "task", '{"description":"count"}'], ["a", "tool", "subagent", "12 lines"], ["a", "tool", "ls", "{}"], ["a", "reply", null, "There are 12."]]);
	expect(new Set(deepagentsMessages(file, 0).events.map((e) => e.project))).toEqual(new Set(["shop"]));
});
test("a damaged message leaves the others, and an empty database has none", () => {
	step("a", 0, new Uint8Array([0x92, 0xa5, 0x61]));
	step("a", 1, [human("h1", "hello")]);
	expect(said()).toEqual([["a", "prompt", null, "hello"]]);
	const db = new Database(file); db.run("DROP TABLE writes"); db.close();
	expect(deepagentsMessages(file, 0)).toEqual({ events: [], newest: 0 });
});
test("MessagePack", () => {
	const of = (...bytes: number[]) => unpack(new Uint8Array(bytes));
	expect([of(0x07), of(0xff), of(0xc2), of(0xc3), of(0xc0), of(0xcc, 200), of(0xce, 0, 1, 0, 0), of(0xcf, 0, 0, 0, 0, 0, 0, 0, 9), of(0xd0, 0x80), of(0xd1, 0xff, 0xfe), of(0xd2, 0xff, 0xff, 0xff, 0xfd), of(0xd3, ...Array(8).fill(255))]).toEqual([7, -1, false, true, null, 200, 65536, 9, -128, -2, -3, -1]);
	expect([of(0xcb, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0), of(0xca, 0x3f, 0x80, 0, 0), of(0xa2, 0x68, 0x69), of(0xd9, 1, 0x61), of(0xdb, 0, 0, 0, 1, 0x62), of(0xdc, 0, 1, 5), of(0xdd, 0, 0, 0, 1, 6)]).toEqual([1.5, 1, "hi", "a", "b", [5], [6]]);
	expect([of(0x81, 0xa1, 0x61, 1), of(0xde, 0, 1, 0xa1, 0x61, 2), of(0xdf, 0, 0, 0, 1, 1, 3)].map((m) => ({ ...(m as object) }))).toEqual([{ a: 1 }, { a: 2 }, { 1: 3 }]);
	expect(of(0xc4, 2, 1, 2)).toEqual(new Uint8Array([1, 2]));
	expect(of(0xd4, 5, 7)).toMatchObject({ code: 5, value: 7 });
	expect(() => of(0xc1)).toThrow("no MessagePack");
	expect(() => of(0xa5, 0x61)).toThrow("ends too early");
});
