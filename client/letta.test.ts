import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFromLettaChannel, isLettaFile, lettaCloudEvents, lettaEvents, lettaFile, lettaId, lettaMeta, lettaResume, lettaTyped } from "./letta";
import { lettaCode } from "./letta-mod";
import { lettaTokens } from "./tokens";

const AGENT = "agent-local-764b7c29-56bf-45f4-aa44-d5a905543da1", AT = "2026-01-01T00:00:00.000Z";
const META = { session: "s", agent: AGENT, cwd: "/home/me/shop/api", sub: false };
const line = (role: string, content: unknown, meta = META) => lettaEvents(JSON.stringify({ type: "message", id: "a1", timestamp: AT, message: { id: "ui-msg-1", role, content } }), meta);
const text = (value: string) => ({ type: "text", text: value });
const REMINDER = "<system-reminder>\n- **Current working directory**: /x\n</system-reminder>";
let dir: string, before: string | undefined;
beforeAll(async () => {
	before = process.env.LETTA_CONFIG_DIR;
	process.env.LETTA_CONFIG_DIR = dir = await mkdtemp(join(tmpdir(), "xm-letta-"));
});
afterAll(async () => {
	if (before === undefined) delete process.env.LETTA_CONFIG_DIR; else process.env.LETTA_CONFIG_DIR = before;
	await rm(dir, { recursive: true });
});

test("prompts, replies and tool calls become events, without Letta's reminders", () => {
	const at = Date.parse(AT);
	expect(line("user", [text(REMINDER), text("fix it")])).toMatchObject([{ uuid: `letta:${AGENT}:${at}:u0`, session_id: "s", ts: AT, kind: "prompt", text: "fix it", project: "shop", client: "letta" }]);
	expect(line("assistant", [text("I look."), { type: "toolCall", name: "Bash", arguments: { command: "ls" } }])).toMatchObject([
		{ uuid: `letta:${AGENT}:${at}:a0`, kind: "reply", text: "I look." }, { uuid: `letta:${AGENT}:${at}:a1`, kind: "tool", tool: "Bash", text: '{"command":"ls"}' }]);
	for (const typed of [REMINDER, "<task-notification>\n<task-id>1</task-id>\n</task-notification>"]) expect(line("user", [text(typed)])).toEqual([]);
	expect(line("toolResult", [text("ok")])).toEqual([]);
	expect(line("user", "fix it", { ...META, sub: true })).toEqual([]);
	expect(lettaTyped(["a", text("b")])).toBe("a\nb");
	expect([isFromLettaChannel([text('<channel-notification source="slack">hi</channel-notification>')]), isFromLettaChannel([text("hi")])]).toEqual([true, false]);
});
test("the tokens of an answer count once, also in a fork", () => {
	const answer = (id: string, role = "assistant") => JSON.stringify({ type: "message", id, timestamp: AT, message: { role, model: "m", content: [text("hello")], usage: { input: 40, output: 7, cacheRead: 60, cacheWrite: 0, reasoning: 2, totalTokens: 107 } } });
	expect(lettaTokens(answer("a1"), META)).toEqual({ uuid: `letta:${AGENT}:${Date.parse(AT)}`, session_id: "s", ts: AT, model: "m", input: 40, output: 7, cache_read: 60, cache_write: 0 });
	expect(lettaTokens(answer("b2"), META)!.uuid).toBe(lettaTokens(answer("a1"), META)!.uuid);
	expect(lettaTokens(answer("a1", "user"), META)).toBeNull();
});
test("a session has an id that no other machine uses, and can be opened again", () => {
	expect([lettaId("local-conv-3", AGENT), lettaId("default", AGENT), lettaId("conv-1f", "agent-2")]).toEqual(["local-conv-3-764b7c29", AGENT, "conv-1f"]);
	expect(lettaResume("local-conv-3-764b7c29")).toEqual(["--conv", "local-conv-3"]);
	expect(lettaResume("conv-764b7c29-56bf")).toEqual(["--conv", "conv-764b7c29-56bf"]);
	expect(lettaResume(AGENT)).toEqual(["--agent", AGENT, "--conv", "default"]);
});
test("a conversation's files say which session it is, and whether another agent started it", async () => {
	const put = async (id: string, extra = {}) => {
		const file = lettaFile(id, AGENT);
		await Bun.write(file, `${JSON.stringify({ type: "session", version: 3, id, timestamp: AT, cwd: "/x" })}\n`);
		await Bun.write(join(file, "../conversation.json"), JSON.stringify({ id, agent_id: AGENT, ...extra }));
		return file;
	};
	const agent = (tags: string[]) => Bun.write(join(dir, "lc-local-backend/agents", `${Buffer.from(AGENT).toString("base64url")}.json`), JSON.stringify({ id: AGENT, tags }));
	const file = await put("local-conv-1");
	expect(file).toContain("/Y29udmVyc2F0aW9uOmxvY2FsLWNvbnYtMQ/messages.jsonl"); // as Letta names it
	expect([isLettaFile(file), isLettaFile("/x/messages.jsonl")]).toEqual([true, false]);
	expect(await lettaMeta(file)).toEqual({ session: "local-conv-1-764b7c29", agent: AGENT, cwd: "/x", sub: false });
	expect(await lettaMeta(await put("local-conv-2", { is_subagent: true }))).toMatchObject({ sub: true });
	await agent(["origin:letta-code", "role:subagent"]);
	expect(await lettaMeta(await put("default"))).toMatchObject({ session: AGENT, sub: true });
	expect(await lettaMeta(join(dir, "none/messages.jsonl"))).toBeNull();
});
test("a conversation in Letta Cloud comes from its messages", () => {
	const message = (message_type: string, rest: object) => ({ id: `message-${message_type}`, date: AT, message_type, ...rest });
	const turn = { conversation_id: "conv-1", agent_id: "agent-2", messages: [message("user_message", { content: [text(REMINDER), text("fix it")] }), message("reasoning_message", { reasoning: "hm" }),
		message("approval_request_message", { tool_call: { name: "Bash", arguments: '{"command":"ls"}' } }), message("tool_call_message", { tool_calls: [{ name: "Read", arguments: "{}" }, { name: "Edit", arguments: "{}" }] }),
		message("tool_return_message", { tool_return: "ok" }), message("assistant_message", { content: "done" }), { message_type: "user_message" }] };
	expect(lettaCloudEvents(turn, "/home/me/shop").map((e) => [e.session_id, e.uuid, e.kind, e.tool, e.text])).toEqual([
		["conv-1", "letta:message-user_message:0", "prompt", null, "fix it"], ["conv-1", "letta:message-approval_request_message:t0", "tool", "Bash", '{"command":"ls"}'],
		["conv-1", "letta:message-tool_call_message:t0", "tool", "Read", "{}"], ["conv-1", "letta:message-tool_call_message:t1", "tool", "Edit", "{}"], ["conv-1", "letta:message-assistant_message:0", "reply", null, "done"]]);
	expect(lettaCloudEvents({ ...turn, conversation_id: null }, null)).toEqual([]);
});

/** Stands in for bun: writes down what it is called with, and answers. */
async function mod(role?: string) {
	const bun = join(dir, "bun.ts"), log = join(dir, "log"), handlers: Record<string, Function> = {}, tools: Record<string, any> = {};
	await Bun.write(bun, `#!${process.execPath}
const input = await Bun.stdin.text(), args = process.argv.slice(2);
require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify([args.slice(1), input.trim().split("\\n").map((l) => JSON.parse(l))]) + "\\n");
if (args[0] === "server") for (const { id, method, params } of input.trim().split("\\n").map((l) => JSON.parse(l))) console.log(JSON.stringify({ id, result: method === "tools/list"
	? { tools: [{ name: "search", description: "d", inputSchema: { type: "object" } }, { name: "remember", description: "d", inputSchema: {} }] }
	: { content: [{ type: "text", text: JSON.stringify(params.arguments ?? null) }], isError: params.arguments?.query === "bad" } }));
else if (args[1] !== "stop") console.log("found by " + args[1]);`);
	await Bun.$`chmod +x ${bun}; rm -f ${log}`.quiet();
	if (role) process.env.LETTA_CODE_AGENT_ROLE = role;
	try {
		await lettaCode({ capabilities: { tools: true, events: { turns: true } }, tools: { register: (tool: any) => { tools[tool.name] = tool; return () => {}; } },
			events: { on: (name, handler) => { handlers[name] = handler; return () => {}; } } }, { bun, hook: "hook", server: "server" });
	} finally { delete process.env.LETTA_CODE_AGENT_ROLE; }
	return { handlers, tools, calls: async () => (await Bun.file(log).text()).trim().split("\n").map((l) => JSON.parse(l)) };
}
test("the mod adds past work to a turn, stores it, and offers the search tools", async () => {
	const { handlers, tools, calls } = await mod();
	const ctx = { cwd: "/x", conversation: { getHistory: async () => [{ id: "m" }] } }, turn = { agentId: "agent-2", conversationId: "conv-1", input: [{ role: "user", content: [text("fix it")] }] };
	const added = await handlers.turn_start!(turn, ctx);
	expect(added.input).toEqual([turn.input[0], { type: "message", role: "user", content: "<system-reminder>\nfound by session-start\n\nfound by prompt\n</system-reminder>" }]);
	expect((await handlers.turn_start!(turn, ctx)).input[1].content).toBe("<system-reminder>\nfound by prompt\n</system-reminder>");
	expect(await handlers.turn_start!({ ...turn, input: [{ type: "approval" }] }, ctx)).toBeUndefined();
	await handlers.turn_end!(turn, ctx);
	await handlers.turn_end!({ ...turn, agentId: AGENT }, ctx);
	const stops = (await calls()).filter(([args]) => args[0] === "stop");
	expect(stops).toEqual([[["stop", "--client", "letta"], [{ agent_id: "agent-2", conversation_id: "conv-1", cwd: "/x", messages: [{ id: "m" }] }]], [["stop", "--client", "letta"], [{ agent_id: AGENT, conversation_id: "conv-1", cwd: "/x" }]]]);
	expect([tools.extra_memory_search.requiresApproval, tools.extra_memory_remember.requiresApproval]).toEqual([false, true]);
	expect(await tools.extra_memory_search.run({ args: { query: "x" } })).toBe('{"query":"x"}');
	expect(await tools.extra_memory_search.run({ args: { query: "bad" } })).toMatchObject({ status: "error" });
});
test("a subagent gets the tools only", async () => {
	const { handlers, tools } = await mod("subagent");
	expect([Object.keys(handlers), Object.keys(tools)]).toEqual([[], ["extra_memory_search", "extra_memory_remember"]]);
});
