import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { XmEvent } from "./events";
import { ingestOpenclaw } from "./ingest";
import { isOpenclawFile, openclawEvents, openclawFiles } from "./openclaw";
import { isPrivate, openclawPlugin } from "./openclaw-plugin";

const START = Date.parse("2026-12-01T10:00:00Z");
const say = (n: number, role: string, content: unknown, rest = {}) => ({ type: "message", id: `m${n}`, timestamp: new Date(START + n * 60_000).toISOString(), message: { role, content, ...rest } });
const OWNER = { __openclaw: { senderIsOwner: true } };
const profile = (id: string) => ({ __openclaw: { senderIdentity: { type: "profile", id } }, provenance: { kind: "external_user" } });
const texts = (entries: object[]) => openclawEvents(entries as never, "s", "/home/me/shop/api").map((e) => e.text);

test("prompts, replies and tool calls become events, without thinking and results", () => {
	expect(openclawEvents([say(1, "user", "fix it", OWNER), say(2, "assistant", [{ type: "thinking", thinking: "hm" }, { type: "text", text: "I look." }, { type: "toolCall", name: "exec", arguments: { command: "ls" } }]),
		say(3, "toolResult", [{ type: "text", text: "secret" }]), { type: "custom_message", id: "x", content: "y" } as never] as never, "s", "/home/me/shop/api")).toMatchObject([
		{ uuid: "openclaw:m1:0", session_id: "s", ts: "2026-12-01T10:01:00.000Z", kind: "prompt", text: "fix it", project: "shop", client: "openclaw" },
		{ uuid: "openclaw:m2:0", kind: "reply", text: "I look." }, { uuid: "openclaw:m2:1", kind: "tool", tool: "exec", text: '{"command":"ls"}' }]);
});
test("only answers to the owner bring their tokens", () => {
	const answer = (n: number) => say(n, "assistant", [{ type: "text", text: "done" }], { model: "m", usage: { input: 40, output: 7, cacheRead: 60, cacheWrite: 0, totalTokens: 107 } });
	const events = openclawEvents([say(1, "user", "mine", OWNER), answer(2), say(3, "user", "a friend's", { __openclaw: { senderIsOwner: false } }), answer(4)] as never, "s", "/x");
	expect(events.map((e) => e.tokens?.map((t) => [t.uuid, t.input, t.cache_read]))).toEqual([undefined, [[`openclaw:m2:${START + 120_000}`, 40, 60]]]);
});
test("only what the owner typed is stored, with the answers to that", () => {
	const answer = (n: number) => say(n, "assistant", [{ type: "text", text: `answer ${n}` }]);
	expect(texts([answer(0), say(1, "user", "mine", OWNER), answer(2),
		say(3, "user", "a friend's", { __openclaw: { senderIsOwner: false } }), answer(4),
		say(5, "user", "[cron:1] daily", { ...OWNER, provenance: { kind: "internal_system" } }), answer(6),
		say(7, "user", "from another session", { provenance: { kind: "inter_session" } }), answer(8),
		say(9, "user", "from the Control UI", profile("gateway-owner")), answer(10),
		say(11, "user", "a colleague's", profile("p-2")), answer(12), say(13, "user", "unknown"), answer(14)])).toEqual(["mine", "answer 2", "from the Control UI", "answer 10"]);
});

let dir: string, file: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
let seq = 0;
function put(session: string, n: number, entry: object, packed = false) {
	const db = new Database(file, { create: true }), text = JSON.stringify(entry);
	db.run("CREATE TABLE IF NOT EXISTS transcript_events (session_id TEXT, seq INTEGER, event_json TEXT, created_at INTEGER, event_zstd BLOB)");
	db.query("INSERT INTO transcript_events VALUES (?, ?, ?, ?, ?)").run(session, seq++, packed ? null : text, START + n * 60_000, packed ? Bun.zstdCompressSync(text) : null);
	db.close();
}
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-openclaw-")); file = join(dir, "openclaw-agent.sqlite"); });
beforeEach(() => { received = []; });
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true, force: true }); });

test("a session is sent once, and later only from the last message of the user on", async () => {
	const state = {};
	put("a", 0, { type: "session", id: "a", cwd: "/home/me/shop" });
	put("a", 1, say(1, "user", "first", OWNER), true);
	put("a", 2, say(2, "assistant", [{ type: "text", text: "done" }]), true);
	const db = new Database(file);
	db.query("INSERT INTO transcript_events VALUES ('a', ?, NULL, ?, NULL)").run(seq++, START); // moved to the archive
	db.close();
	expect(await ingestOpenclaw(config, file, state)).toBe(2);
	expect(received).toMatchObject([{ text: "first", cwd: "/home/me/shop", session_id: "a" }, { text: "done" }]);
	received = [];
	put("a", 60, say(60, "user", "second", OWNER));
	put("a", 61, say(61, "assistant", [{ type: "text", text: "done too" }]));
	await ingestOpenclaw(config, file, state);
	expect(received.map((e) => e.text)).toEqual(["first", "done", "second", "done too"]); // the last 10 minutes are read again
	received = [];
	put("a", 120, say(120, "assistant", [{ type: "text", text: "late" }]));
	await ingestOpenclaw(config, file, state);
	received = [];
	put("a", 180, say(180, "assistant", [{ type: "text", text: "later" }]));
	await ingestOpenclaw(config, file, state);
	expect(received.map((e) => e.text)).toEqual(["second", "done too", "late", "later"]);
	expect(isOpenclawFile(file)).toBe(true);
});
test("nothing is looked for before the plugin was approved", () => {
	expect(openclawFiles(0, false)).toEqual([]);
});

test("recall stays with the owner's own terminal and window", () => {
	const main = { trigger: "user", sessionKey: "agent:main:main" };
	expect(isPrivate(main)).toBe(true);
	expect(isPrivate({ ...main, channel: "webchat", messageProvider: "webchat", senderId: "cli", requesterDeviceId: "d" })).toBe(true);
	for (const other of [{ trigger: "cron" }, { trigger: undefined }, { messageProvider: "telegram", senderId: "7" }, { channel: "slack" }, { senderId: "7" }, { messageProvider: "webchat" },
		{ sessionKey: "agent:main:telegram:group:7" }, { sessionKey: "agent:main:subagent:1" }]) expect(isPrivate({ ...main, ...other })).toBe(false);
});
test("the plugin adds recent work to a session's first prompt, matches to every prompt, and stores a finished run", async () => {
	const hook = join(dir, "hook.ts"), calls = join(dir, "calls");
	await Bun.write(hook, `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ mode: process.argv[2], client: process.argv[4], ...JSON.parse(await Bun.stdin.text()) }) + "\\n");
if (process.argv[2] !== "stop") console.log("from " + process.argv[2]);`);
	const load = (bun: string) => {
		const on: Record<string, (event: object, ctx: object) => Promise<unknown>> = {};
		openclawPlugin({ bun, hook, agents: "/agents" }).register({ on: (name: string, handler: never) => { on[name] = handler; } } as never);
		return on;
	};
	const on = load(process.execPath), ctx = { trigger: "user", sessionId: "s", sessionKey: "agent:main:main", agentId: "main", workspaceDir: "/w" };
	expect(await on.before_prompt_build({ prompt: "fix it" }, ctx)).toEqual({ prependContext: "from session-start\n\nfrom prompt" });
	expect(await on.before_prompt_build({ prompt: "fix it" }, ctx)).toEqual({ prependContext: "from prompt" });
	expect(await on.before_prompt_build({ prompt: "all of it", currentUserMessage: "" }, ctx)).toBeUndefined();
	expect(await on.before_prompt_build({ prompt: "fix it" }, { ...ctx, messageProvider: "telegram" })).toBeUndefined();
	await on.agent_end({}, { ...ctx, trigger: "cron" });
	await on.agent_end({}, ctx);
	const all = (await Bun.file(calls).text()).trim().split("\n").map((l) => JSON.parse(l));
	expect(all.filter((c) => c.mode === "stop")).toEqual([{ mode: "stop", client: "openclaw", session_id: "s", cwd: "/w", transcript_path: "/agents/main/agent/openclaw-agent.sqlite" }]);
	expect(await load(join(dir, "none")).before_prompt_build({ prompt: "x" }, ctx)).toBeUndefined();
});
