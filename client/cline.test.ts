import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clineEvents, clineFiles, clineManifest, clineSessionFiles } from "./cline";
import { clinePlugin } from "./cline-plugin";
import type { XmEvent } from "./events";
import { ingestCline } from "./ingest";

const START = Date.parse("2026-12-01T10:00:00Z"), before = process.env.CLINE_SESSION_DATA_DIR;
const say = (n: number, role: string, content: unknown, rest = {}) => ({ id: `m${n}`, role, ts: START + n * 60_000, content, ...rest });
const text = (value: string) => [{ type: "text", text: value }];
let dir: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
async function put(session: string, messages: object[], { source = "cli", origin = {}, file = session } = {}) {
	const path = join(dir, session, `${file}.messages.json`);
	await Bun.write(join(dir, session, `${session}.json`), JSON.stringify({ source, cwd: "/home/me/shop/api", metadata: { sessionHistoryOrigin: origin } }));
	await Bun.write(path, JSON.stringify({ messages }));
	return path;
}
beforeAll(async () => { process.env.CLINE_SESSION_DATA_DIR = dir = await mkdtemp(join(tmpdir(), "xm-cline-")); });
beforeEach(() => { received = []; });
afterAll(async () => {
	server.stop(true);
	if (before === undefined) delete process.env.CLINE_SESSION_DATA_DIR; else process.env.CLINE_SESSION_DATA_DIR = before;
	await rm(dir, { recursive: true, force: true });
});

test("an answer brings its tokens", async () => {
	const { events } = await clineEvents(await put("t", [say(1, "user", text("fix it")), say(2, "assistant", text("done"), { modelInfo: { id: "m", provider: "p" }, metrics: { inputTokens: 100, outputTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 0 } })]));
	expect(events.map((e) => e.tokens)).toEqual([undefined, [{ uuid: `cline:m2:${START + 120_000}`, ts: "2026-12-01T10:02:00.000Z", model: "m", input: 40, output: 5, cache_read: 60, cache_write: 0 }]]);
});
test("prompts, replies and tool calls become events, without what Cline adds", async () => {
	const path = await put("a", [say(1, "user", text('<user_input mode="act">fix it</user_input>')), say(2, "user", text('<hook_context source="RunStart">old</hook_context>')),
		say(3, "assistant", [{ type: "thinking", thinking: "hm" }, ...text("I look."), { type: "tool_use", name: "run_commands", input: { commands: ["ls"] } }]),
		say(4, "user", [{ type: "tool_result", content: "secret" }]), say(5, "user", text("[SYSTEM] go on")), say(6, "user", text("a reminder"), { metadata: { displayRole: "system" } }),
		say(7, "assistant", [{ type: "tool_use", name: "submit_and_exit", input: { summary: "It is fixed." } }])]);
	const { events, newest } = await clineEvents(path);
	expect(events).toMatchObject([
		{ uuid: `cline:m1:${START + 60_000}:0`, session_id: "a", ts: "2026-12-01T10:01:00.000Z", kind: "prompt", text: "fix it", project: "shop", cwd: "/home/me/shop/api", client: "cline" },
		{ kind: "reply", text: "I look." }, { kind: "tool", tool: "run_commands", text: '{"commands":["ls"]}' }, { kind: "reply", text: "It is fixed." }]);
	expect(events).toHaveLength(4);
	expect(newest).toBe(START + 7 * 60_000);
});
test("a subagent's messages belong to the session that started it", async () => {
	await put("b", [say(1, "user", text("delegate"))]);
	const child = await put("b", [say(2, "user", text("look at it")), say(3, "assistant", text("looked"))], { file: "agent_1" });
	expect((await clineEvents(child)).events).toMatchObject([{ session_id: "b", kind: "tool", tool: "subagent", text: "look at it" }, { session_id: "b", kind: "tool", tool: "subagent", text: "looked" }]);
	expect((await clineSessionFiles("b")).sort()).toEqual([child, join(dir, "b", "b.messages.json")]);
});
test("chats that Cline answers for others and scheduled runs are left out", async () => {
	for (const [name, options] of [["c1", { source: "telegram" }], ["c2", { source: "unknown" }], ["c3", { origin: { trigger: "schedule" } }]] as const) {
		const path = await put(name, [say(1, "user", text("hello"))], options);
		expect(await clineManifest(path)).toBeNull();
		expect((await clineEvents(path)).events).toEqual([]);
	}
	const lost = join(dir, "c4", "c4.messages.json");
	await Bun.write(lost, JSON.stringify({ messages: [say(1, "user", text("hello"))] }));
	expect((await clineEvents(lost)).events).toEqual([]);
});
test("a session is sent once, and later only from shortly before its newest message on", async () => {
	const state = {}, first = [say(1, "user", text("first")), say(2, "assistant", text("done"))];
	const path = await put("d", first);
	expect(await ingestCline(config, path, state)).toBe(2);
	expect(await ingestCline(config, path, state)).toBe(0);
	received = [];
	await put("d", [...first, say(60, "user", text("second"))]);
	await utimes(path, new Date(), new Date(Date.now() + 5000));
	await ingestCline(config, path, state);
	received = [];
	await put("d", [...first, say(60, "user", text("second")), say(61, "assistant", text("done too"))]);
	await utimes(path, new Date(), new Date(Date.now() + 9000));
	await ingestCline(config, path, state);
	expect(received.map((e) => e.text)).toEqual(["second", "done too"]);
	expect(await Array.fromAsync(clineFiles(Date.now() + 8000))).toEqual([path]);
});
test("the plugin adds recent work to a session's first prompt, matches to every prompt, and stores a finished run", async () => {
	const hook = join(dir, "hook.ts"), calls = join(dir, "calls");
	await Bun.write(hook, `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ mode: process.argv[2], client: process.argv[4], ...JSON.parse(await Bun.stdin.text()) }) + "\\n");
if (process.argv[2] !== "stop") console.log("from " + process.argv[2]);`);
	const load = (bun: string) => { const plugin = clinePlugin({ bun, hook }); plugin.setup({}, { session: { sessionId: "s" }, cwd: "/w" }); return plugin.hooks; };
	const { beforeRun, afterRun } = load(process.execPath);
	const messages = [{ role: "user", content: text('<user_input mode="act">fix it</user_input>') }, { role: "user", content: text("a reminder"), metadata: { displayRole: "system" } }];
	expect(await beforeRun({ snapshot: { messages } })).toEqual({ appendContext: "from session-start\n\nfrom prompt" });
	expect(await beforeRun({ snapshot: { messages } })).toEqual({ appendContext: "from prompt" });
	expect(await beforeRun({ snapshot: { messages, parentAgentId: "p" } })).toBeUndefined();
	await afterRun({ snapshot: { parentAgentId: "p" } });
	await afterRun({ snapshot: {} });
	const all = (await Bun.file(calls).text()).trim().split("\n").map((l) => JSON.parse(l));
	expect(all.filter((c) => c.mode === "prompt")[0]).toEqual({ mode: "prompt", client: "cline", session_id: "s", cwd: "/w", prompt: "fix it" });
	expect(all.filter((c) => c.mode === "stop")).toEqual([{ mode: "stop", client: "cline", session_id: "s", cwd: "/w" }]);
	expect(await load(join(dir, "none")).beforeRun({ snapshot: { messages } })).toBeUndefined();
});
test("a file that was read before its tokens were counted is read once more", async () => {
	const path = await put("again", [say(1, "user", text("fix it")), say(2, "assistant", text("done"))]), state: Record<string, { offset: number; size: number; counted?: boolean }> = {};
	await ingestCline(config, path, state);
	delete state[path]!.counted;
	expect(await ingestCline(config, path, state)).toBe(2);
	expect(await ingestCline(config, path, state)).toBe(0);
});
