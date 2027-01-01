import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetOldForGrok, grokEvents, grokMeta, isGrokFile, keepForGrok, takeForGrok } from "./grok";

const META = { session: "s1", cwd: "/home/me/shop/api", subagent: false }, time = Date.parse("2026-01-01T00:00:00Z");
const line = (update: object, meta = META, method = "session/update") => grokEvents(JSON.stringify({ timestamp: 9, method, params: { sessionId: "s1", update, _meta: { eventId: "s1-4", agentTimestampMs: time } } }), meta);
const said = (sessionUpdate: string, text: string) => ({ sessionUpdate, content: { type: "text", text } });
const call = (name: string, rawInput: object) => ({ sessionUpdate: "tool_call", toolCallId: "c", title: name, rawInput, _meta: { "x.ai/tool": { name } } });
let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-grok-")); });
afterAll(() => rm(dir, { recursive: true }));

test("prompts, replies and tool calls become events, without what Grok adds", () => {
	expect(line(said("user_message_chunk", "fix it"))).toMatchObject([{ uuid: `grok-build:s1-4:${time}`, session_id: "s1", ts: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", client: "grok-build" }]);
	expect(line(said("agent_message_chunk", "Done."))).toMatchObject([{ kind: "reply", text: "Done." }]);
	expect(line(call("run_terminal_command", { command: "ls" }))).toMatchObject([{ kind: "tool", tool: "run_terminal_command", text: '{"command":"ls"}' }]);
	expect(line(call("use_tool", { tool_name: "extra-memory__search", tool_input: { query: "x" } }))).toMatchObject([{ tool: "extra-memory__search", text: '{"query":"x"}' }]);
	for (const none of [said("user_message_chunk", "<system-reminder>\nA subagent completed\n</system-reminder>"), said("agent_thought_chunk", "hm"), { sessionUpdate: "tool_call_update", rawInput: {} }, { sessionUpdate: "user_message_chunk", content: { type: "image" } }]) expect(line(none)).toEqual([]);
	expect(line({ sessionUpdate: "turn_completed" }, META, "_x.ai/session/update")).toEqual([]);
});
test("a subagent's text is tool output, in the session that started it", async () => {
	const sub = { ...META, subagent: true };
	expect(line(said("user_message_chunk", "look"), sub)).toMatchObject([{ kind: "tool", tool: "subagent", text: "look" }]);
	expect(line(call("search_replace", { file_path: "a" }), sub)).toMatchObject([{ tool: "search_replace" }]);

	const at = (session: string, name = "updates.jsonl") => join(dir, "sessions/%2Fhome%2Fme%2Fshop%2Fapi", session, name);
	expect(await grokMeta(at("s1"))).toBeNull(); // not written yet: read later
	await Bun.write(at("s1", "summary.json"), JSON.stringify({ info: { id: "s1", cwd: META.cwd }, session_kind: "headless" }));
	await Bun.write(at("s2", "summary.json"), JSON.stringify({ info: { id: "s2", cwd: META.cwd }, session_kind: "subagent" }));
	expect(await grokMeta(at("s1"))).toEqual(META);
	expect(await grokMeta(at("s2"))).toEqual({ ...sub, session: "s2" });
	await Bun.write(at("s1", "subagents/s2/meta.json"), "{}");
	expect(await grokMeta(at("s2"))).toEqual(sub);
	expect([at("s1"), at("s1", "chat_history.jsonl"), join(dir, "sessions/x/prompt_history.jsonl")].map(isGrokFile)).toEqual([true, false, false]);
});
test("what waits for a tool call is given once, and not kept for ever", async () => {
	const waiting = join(dir, "waiting");
	expect(await takeForGrok("s1", waiting)).toBeNull();
	await keepForGrok("s1", "prompt", "hits", waiting);
	await keepForGrok("s1", "start", "recent", waiting);
	expect((await Promise.all([takeForGrok("s1", waiting), takeForGrok("s2", waiting)]))).toEqual(["recent\n\nhits", null]);
	await keepForGrok("s1", "prompt", "hits", waiting);
	await keepForGrok("s1", "prompt", null, waiting);
	expect(await takeForGrok("s1", waiting)).toBeNull();
	await keepForGrok("../s3", "start", "old", waiting);
	await keepForGrok("s4", "start", "new", waiting);
	await utimes(join(waiting, "___s3.start"), 1, 1);
	await forgetOldForGrok(waiting);
	expect(await readdir(waiting)).toEqual(["s4.start"]);
});
test("the hooks say nothing about a prompt, and give what they found with the next tool call", async () => {
	const server = Bun.serve({ port: 0, fetch: () => Response.json({ project: "shop", sessions: [{ session_id: "a", machine: "mac", account: null, client: "codex", last_ts: "2026-12-01T10:00:00Z", first_prompt: "dig the tunnel", last_reply: null }], work_state: [] }) });
	const hook = async (mode: string, input: object, args = ["--client", "grok-build"]) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "hook.ts"), mode, ...args], { stdin: new Blob([JSON.stringify({ session_id: "s1", cwd: dir, ...input })]), stdout: "pipe",
			env: { ...process.env, HOME: dir, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "x", GROK_HOOK_EVENT: "any" } });
		return new Response(proc.stdout).text();
	};
	try {
		expect(await hook("session-start", { hook_event_name: "SessionStart" }, [])).toBe(""); // the hook of Claude Code, which Grok runs too
		expect(await hook("tool", { hook_event_name: "PreToolUse" })).toBe("");
		expect(await hook("session-start", { hook_event_name: "SessionStart" })).toBe("");
		const { hookSpecificOutput: out } = JSON.parse(await hook("tool", { hook_event_name: "PreToolUse" }));
		expect(out).toEqual({ hookEventName: "PreToolUse", additionalContext: expect.stringContaining("dig the tunnel") });
		expect(await hook("tool", { hook_event_name: "PreToolUse" })).toBe("");
	} finally { server.stop(true); }
});
