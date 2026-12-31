import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isKimiFile, kimiEvents, kimiMeta, kimiText } from "./kimi";

const META = { session: "session_1", cwd: "/home/me/shop/api", subagent: false };
const time = Date.parse("2026-01-01T00:00:00Z");
const HOOK = { type: "text", text: "<hook_result>old work</hook_result>", meta: { contentType: "text/xml", source: "user prompt submit hook" } };
const user = (text: string, origin?: object, meta = META) => kimiEvents(JSON.stringify({ type: "context.append_message", time, message: { role: "user", id: "msg_1", content: [HOOK, { type: "text", text }], origin } }), meta);
const step = (event: object, meta = META) => kimiEvents(JSON.stringify({ type: "context.append_loop_event", time, event: { uuid: "e1", ...event } }), meta);

test("prompts, replies and tool calls become events, without what hooks and thinking add", () => {
	const prompt = [{ uuid: "kimi:msg_1", session_id: "session_1", ts: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", client: "kimi" }];
	expect(user("fix it", { kind: "user" })).toMatchObject(prompt);
	expect(user("fix it")).toMatchObject(prompt); // an older version
	expect(step({ type: "content.part", part: { type: "text", text: "Done." } })).toMatchObject([{ uuid: "kimi:e1", kind: "reply", text: "Done." }]);
	expect(step({ type: "content.part", part: { type: "think", think: "hm" } })).toEqual([]);
	expect(step({ type: "tool.call", name: "Write", args: { path: "a.txt" } })).toMatchObject([{ uuid: "kimi:e1", kind: "tool", tool: "Write", text: '{"path":"a.txt"}' }]);
	expect(step({ type: "tool.result", result: { output: "x" } })).toEqual([]);
});
test("a skill or command is stored as it was typed", () => {
	expect(user("the whole skill", { kind: "skill_activation", trigger: "user-slash", skillName: "review", skillArgs: "the parser" })).toMatchObject([{ kind: "prompt", text: "/review the parser" }]);
	expect(user("the whole command", { kind: "plugin_command", trigger: "user-slash", pluginId: "p", commandName: "go" })).toMatchObject([{ text: "/p:go" }]);
});
test("what nobody typed is left out", () => {
	for (const origin of [{ kind: "injection", variant: "date_change" }, { kind: "cron_job" }, { kind: "compaction_summary" }, { kind: "hook_result" }, { kind: "system_trigger", name: "subagent" }, { kind: "skill_activation", trigger: "model" }, { kind: "shell_command", phase: "output" }]) {
		expect(user("x", origin)).toEqual([]);
	}
	expect(kimiEvents(JSON.stringify({ type: "turn.prompt", time, input: [{ type: "text", text: "x" }] }), META)).toEqual([]);
	expect(kimiEvents(JSON.stringify({ type: "metadata", created_at: time }), META)).toEqual([]);
});
test("a subagent's text is tool output, and its tool calls are kept", () => {
	const sub = { ...META, subagent: true };
	expect(user("look", { kind: "system_trigger", name: "subagent" }, sub)).toMatchObject([{ kind: "tool", tool: "subagent", text: "look" }]);
	expect(step({ type: "content.part", part: { type: "text", text: "found" } }, sub)).toMatchObject([{ kind: "tool", tool: "subagent", text: "found" }]);
	expect(step({ type: "tool.call", name: "Edit" }, sub)).toMatchObject([{ tool: "Edit", text: "{}" }]);
});
test("a hook's prompt is a list of parts", () => {
	expect(kimiText([{ type: "text", text: "fix " }, { type: "image_url" }, { type: "text", text: "it" }])).toBe("fix it");
	expect(kimiText(undefined)).toBe("");
});
test("the session comes from the path and its folder from state.json", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-kimi-")), session = join(dir, "sessions/wd_shop_1/session_1");
	const wire = (agent: string) => join(session, "agents", agent, "wire.jsonl");
	expect(await kimiMeta(wire("main"))).toBeNull(); // not written yet: read later
	await Bun.write(join(session, "state.json"), '{"cwd":"/home/me/shop/api"}');
	expect(await kimiMeta(wire("main"))).toEqual(META);
	expect(await kimiMeta(wire("agent-0"))).toEqual({ ...META, subagent: true });
	expect([wire("main"), join(session, "wire.jsonl"), "/h/.codex/sessions/2026/a.jsonl"].map(isKimiFile)).toEqual([true, false, false]);
	await rm(dir, { recursive: true });
});
