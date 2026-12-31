import { expect, test } from "bun:test";
import { codebuddyEvents, isCodebuddyFile, isFromChannel } from "./codebuddy";

const FILE = "/h/.codebuddy/projects/h-shop/s.jsonl", CHILD = "/h/.codebuddy/projects/h-shop/s/subagents/agent-1.jsonl";
const line = (rest: object) => JSON.stringify({ id: "i1", sessionId: "s", timestamp: Date.parse("2026-01-01T00:00:00Z"), type: "message", cwd: "/home/me/shop/api", ...rest });
const user = (...texts: string[]) => ({ role: "user", content: texts.map((text) => ({ type: "input_text", text })) });
const reply = { role: "assistant", content: [{ type: "output_text", text: "I look." }] };

test("prompts, replies and tool calls become events, without what hooks add", () => {
	expect(codebuddyEvents(line(user('<system-reminder data-role="hook">old work</system-reminder>', "fix it")), FILE)).toEqual([expect.objectContaining(
		{ uuid: "codebuddy:i1", session_id: "s", ts: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", cwd: "/home/me/shop/api", client: "codebuddy" })]);
	expect(codebuddyEvents(line(reply), FILE)).toMatchObject([{ kind: "reply", text: "I look." }]);
	expect(codebuddyEvents(line({ type: "function_call", name: "Bash", arguments: '{"command":"ls"}' }), FILE)).toMatchObject([{ kind: "tool", tool: "Bash", text: '{"command":"ls"}' }]);
	for (const type of ["function_call_result", "session-meta", "file-history-snapshot", "reasoning"]) expect(codebuddyEvents(line({ ...reply, type }), FILE)).toEqual([]);
});
test("a call through DeferExecuteTool is stored under the name of the real tool", () => {
	const call = (input: string) => codebuddyEvents(line({ type: "function_call", name: "DeferExecuteTool", arguments: input }), FILE);
	expect(call('{"toolName":"mcp__db__query","params":{"q":1}}')).toMatchObject([{ tool: "mcp__db__query", text: '{"q":1}' }]);
	for (const broken of ["{}", "null", "{"]) expect(call(broken)).toMatchObject([{ tool: "DeferExecuteTool", text: broken }]);
});
test("what nobody typed here is left out", () => {
	for (const providerData of [{ isMeta: true }, { skipRun: true }, { isSummary: true }, { compactType: "auto" }, { teammateMessage: { from: "a" } }, { agent: "compact" }]) expect(codebuddyEvents(line({ ...user("x"), providerData }), FILE)).toEqual([]);
	expect(codebuddyEvents(line(user('<channel source="wecom" sender="a">hello</channel>')), FILE)).toEqual([]);
	expect(isFromChannel("which channel is it")).toBe(false);
});
test("a subagent's text is tool output of the session that started it", () => {
	expect(codebuddyEvents(line({ ...user("look"), sessionId: "own" }), CHILD)).toMatchObject([{ session_id: "s", kind: "tool", tool: "subagent", text: "look" }]);
	expect(codebuddyEvents(line({ ...reply, sessionId: "own" }), CHILD)).toMatchObject([{ session_id: "s", kind: "tool", tool: "subagent", text: "I look." }]);
});
test("only its own session files are read as such", () => {
	expect([FILE, CHILD, "/h/.claude/projects/h-shop/s.jsonl", "/h/.qwen/projects/h-shop/chats/a.jsonl"].map(isCodebuddyFile)).toEqual([true, true, false, false]);
});
