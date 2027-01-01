import { Database } from "bun:sqlite";
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mastraCode } from "./mastracode-plugin";
import { isMastracodeFile, mastracodeFiles, mastracodeMessages } from "./mastracode";

const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, second)).toISOString(), before = process.env.MASTRA_APP_DATA_DIR;
let dir = "", file: string;
const change = (use: (db: Database) => void) => { const db = new Database(file, { create: true }); use(db); db.close(); };
const thread = (id: string, metadata: object, second = 0) => change((db) => db.query("INSERT INTO mastra_threads VALUES (?, jsonb(?), ?)").run(id, JSON.stringify(metadata), at(second)));
const put = (id: string, chat: string, role: string, second: number, ...parts: object[]) => change((db) => db.query("INSERT INTO mastra_messages VALUES (?, ?, ?, ?, ?, ?)")
	.run(id, chat, JSON.stringify({ format: 2, parts }), role, role === "signal" ? "user" : "v2", at(second)));
const text = (words: string, second?: number) => ({ type: "text", text: words, ...(second === undefined ? {} : { createdAt: Date.parse(at(second)) }) });
const call = (toolName: string, args: object) => ({ type: "tool-invocation", toolInvocation: { toolName, args, state: "result", result: "secret" } });
const said = (since = 0) => mastracodeMessages(file, since).events.map((e) => [e.session_id, e.kind, e.tool, e.text]);

const clean = () => (dir ? rm(dir, { recursive: true, force: true }) : undefined);
beforeEach(async () => {
	await clean();
	process.env.MASTRA_APP_DATA_DIR = dir = await mkdtemp(join(tmpdir(), "xm-mastra-"));
	file = join(dir, "mastra.db");
	change((db) => { db.run("CREATE TABLE mastra_threads (id TEXT, metadata TEXT, updatedAt TEXT)"); db.run("CREATE TABLE mastra_messages (id TEXT, thread_id TEXT, content TEXT, role TEXT, type TEXT, createdAt TEXT)"); });
});
afterAll(async () => {
	if (before === undefined) delete process.env.MASTRA_APP_DATA_DIR; else process.env.MASTRA_APP_DATA_DIR = before;
	await clean();
});

test("prompts, replies and tool calls of a chat, whose answer grows in one message", () => {
	thread("t1", { projectPath: "/w/shop" });
	put("m1", "t1", "signal", 1, text("fix the parser"));
	put("m2", "t1", "assistant", 2, text("I look.", 2), call("execute_command", { command: "ls" }), { type: "step-start" }, text("Done.", 40));
	change((db) => db.query("INSERT INTO mastra_messages VALUES ('m3', 't1', ?, 'signal', 'system-reminder', ?)").run(JSON.stringify({ parts: [text("remember")] }), at(3)));
	put("m4", "t1", "user", 50, text("thanks"));
	expect(said()).toEqual([["t1", "prompt", null, "fix the parser"], ["t1", "reply", null, "I look."], ["t1", "tool", "execute_command", '{"command":"ls"}'], ["t1", "reply", null, "Done."], ["t1", "prompt", null, "thanks"]]);
	expect(mastracodeMessages(file, 0)).toMatchObject({ newest: Date.parse(at(50)), events: [{ uuid: "mastracode:m1:0", ts: at(1), project: "shop", cwd: "/w/shop", client: "mastracode" }, {}, {}, { uuid: "mastracode:m2:3", ts: at(40) }, {}] });
	expect(said(Date.parse(at(30)))).toEqual([["t1", "reply", null, "Done."], ["t1", "prompt", null, "thanks"]]);
	expect(mastracodeFiles(0)).toEqual([file]);
	expect(mastracodeFiles(Date.now() + 60_000)).toEqual([]);
	expect([file, "/x/state.db"].map(isMastracodeFile)).toEqual([true, false]);
});
test("a copied chat does not repeat the other, and a subagent belongs to the chat that started it", () => {
	thread("t1", { projectPath: "/w/shop" }); put("m1", "t1", "signal", 1, text("one"));
	thread("t2", { clone: { sourceThreadId: "t1", clonedAt: at(5) } }); put("c1", "t2", "signal", 1, text("one")); put("m2", "t2", "signal", 6, text("two"));
	thread("t3", { __mastra_thread_branch: { state: "ready", parentThreadId: "t2" } }); put("m3", "t3", "signal", 7, text("three"));
	thread("t4", { forkedSubagent: true, parentThreadId: "t1", clone: { sourceThreadId: "t1", clonedAt: at(8) } }); put("c2", "t4", "signal", 1, text("one")); put("m4", "t4", "user", 9, text("look")); put("m5", "t4", "assistant", 10, text("found"));
	put("m6", "gone", "user", 11, text("lost"));
	change((db) => db.run(`INSERT INTO mastra_messages VALUES ('m7', 't1', '{', 'user', 'v2', '${at(12)}')`));
	expect(said()).toEqual([["t1", "prompt", null, "one"], ["t2", "prompt", null, "two"], ["t3", "prompt", null, "three"], ["t1", "tool", "subagent", "look"], ["t1", "tool", "subagent", "found"]]);
	expect(new Set(mastracodeMessages(file, 0).events.map((e) => e.project))).toEqual(new Set(["shop"]));
});
test("the tokens of a chat count for the session that the person sees", () => {
	const tokenUsage = { promptTokens: 105, completionTokens: 7, totalTokens: 112, cachedInputTokens: 60, cacheCreationInputTokens: 5, reasoningTokens: 2 };
	thread("t1", { currentModelId: "mastracode/x/m", tokenUsage }, 10);
	thread("t2", { forkedSubagent: true, parentThreadId: "t1", tokenUsage }, 30);
	thread("t3", { currentModelId: "x/m" }, 30);
	const count = { input: 40, output: 7, cache_read: 60, cache_write: 5, session_id: "t1" };
	expect(mastracodeMessages(file, 0).counts).toEqual([{ ...count, uuid: "mastracode:t1", ts: at(10), model: "m" }, { ...count, uuid: "mastracode:t2", ts: at(30), model: null }]);
	expect(mastracodeMessages(file, Date.parse(at(20))).counts.map((c) => c.uuid)).toEqual(["mastracode:t2"]);
});
test("a database without a chat yet is no error", () => {
	change((db) => { db.run("DROP TABLE mastra_messages"); });
	expect(mastracodeMessages(file, 0)).toEqual({ events: [], counts: [], newest: 0 });
});

test("the plugin adds what is found to the request and not to the chat", async () => {
	const hook = join(dir, "hook.ts"), calls = join(dir, "calls");
	await Bun.write(hook, `const input = JSON.parse(await Bun.stdin.text()); const mode = process.argv[2];
		require("node:fs").appendFileSync(${JSON.stringify(calls)}, mode + " " + input.session_id + " " + (input.prompt ?? "") + "\\n");
		if (mode !== "stop" && input.prompt !== "nothing") console.log(mode + " of " + input.prompt);`);
	const { processors } = mastraCode({ bun: process.execPath, hook }), { input: [recall], output: [store] } = processors({ cwd: "/w/shop", getActiveSession: () => ({ thread: { getId: () => "t1" } }) });
	const ask = (words: string, threadId = "t1", role = "signal") => { const messages = [{ role, type: role === "signal" ? "user" : "v2", threadId, content: { parts: [text(words)] } }]; return recall!.processInput({ messages }).then((after) => expect(after).toBe(messages)); };
	const user = (...parts: string[]) => ({ role: "user", content: parts.map((p) => text(p)) }), answer = { role: "assistant", content: [text("ok")] };
	await ask("go on");
	const first = recall!.processLLMRequest({ prompt: [{ role: "system", content: "s" }, user("go on")] })!.prompt;
	expect(first).toEqual([{ role: "system", content: "s" }, user("go on", "session-start of go on\n\nprompt of go on")]);
	await ask("nothing"); await ask("go on");
	await ask("task of a subagent", "t4"); await ask("an answer", "t1", "assistant");
	// The start of the chat is as before, so a model's cache of it still counts.
	const later = recall!.processLLMRequest({ prompt: [{ role: "system", content: "s" }, user("go on"), answer, user("nothing"), answer, user("go on")] })!.prompt;
	expect(later).toEqual([...first, answer, user("nothing"), answer, user("go on", "prompt of go on")]);
	await store!.processOutputResult({ messages: [{ role: "assistant", threadId: "t1" }] });
	expect((await Bun.file(calls).text()).trim().split("\n").sort()).toEqual(["prompt t1 go on", "prompt t1 go on", "prompt t1 nothing", "session-start t1 go on", "stop t1"]);
});
