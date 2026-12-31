import { expect, test } from "bun:test";
import { isQwenFile, qwenEvents } from "./qwen";

const line = (type: string, parts: object[], rest: object = {}) => JSON.stringify({ uuid: "u1", sessionId: "s", timestamp: "2026-01-01T00:00:00Z", type, cwd: "/home/me/shop/api", message: { parts }, ...rest });

test("prompts, replies and tool calls become events, without what hooks and thinking add", () => {
	const context = { text: "<qwen:user-prompt-submit-context>\nold work\n</qwen:user-prompt-submit-context>" };
	const prompt = [{ uuid: "qwen:u1:0", session_id: "s", kind: "prompt", text: "fix it", project: "shop", client: "qwen" }];
	expect(qwenEvents(line("user", [{ text: "fix it" }, context], { provenance: "real_user", systemPayload: { displayText: "fix it" } }))).toMatchObject(prompt);
	expect(qwenEvents(line("user", [{ text: "fix it" }, context]))).toMatchObject(prompt); // an older version
	expect(qwenEvents(line("user", [{ text: "and the tests" }], { provenance: "real_user", subtype: "mid_turn_user_message" }))).toMatchObject([{ kind: "prompt" }]);
	expect(qwenEvents(line("assistant", [{ text: "hm", thought: true }, { text: "I look." }, { functionCall: { name: "edit", args: { file_path: "/a" } } }, { functionCall: { name: "run_shell_command" } }])))
		.toMatchObject([{ uuid: "qwen:u1:0", kind: "reply", text: "I look." }, { uuid: "qwen:u1:1", kind: "tool", tool: "edit", text: '{"file_path":"/a"}' }, { uuid: "qwen:u1:2", tool: "run_shell_command", text: "{}" }]);
});
test("a call through tool_call is stored under the name of the real tool", () => {
	expect(qwenEvents(line("assistant", [{ functionCall: { name: "tool_call", args: { name: "mcp__db__query", arguments: { q: 1 } } } }, { functionCall: { name: "tool_call", args: null } }])))
		.toMatchObject([{ tool: "mcp__db__query", text: '{"q":1}' }, { tool: "tool_call", text: "{}" }]);
});
test("what nobody typed is left out", () => {
	for (const rest of [{ provenance: "system", subtype: "notification" }, { subtype: "cron" }, { provenance: "mod_prompt" }, { provenance: "goal_runtime", subtype: "goal_runtime" }, { provenance: "external_agent" }]) {
		expect(qwenEvents(line("user", [{ text: "x" }], rest))).toEqual([]);
	}
	for (const type of ["system", "tool_result"]) expect(qwenEvents(line(type, [{ text: "x" }]))).toEqual([]);
	expect(qwenEvents(JSON.stringify({ type: "user", uuid: "u", sessionId: "s", timestamp: "2026-01-01T00:00:00Z" }))).toEqual([]);
});
test("a subagent's text is tool output, and its tool calls are kept", () => {
	expect(qwenEvents(line("user", [{ text: "look" }], { isSidechain: true }))).toMatchObject([{ kind: "tool", tool: "subagent", text: "look" }]);
	expect(qwenEvents(line("assistant", [{ functionCall: { name: "edit", args: {} } }], { isSidechain: true }))).toMatchObject([{ kind: "tool", tool: "edit" }]);
	expect(qwenEvents(line("assistant", [{ text: "found" }], { isSidechain: true }))).toMatchObject([{ kind: "tool", tool: "subagent", text: "found" }]);
});
test("only session files are read as such", () => {
	expect(["/h/.qwen/projects/-h-shop/chats/a.jsonl", "/h/.qwen/projects/-h-shop/subagents/s/agent-1.jsonl", "/h/.claude/projects/-h-shop/a.jsonl", "/h/.claude/projects/-h-shop/s/subagents/agent-1.jsonl", "/h/.qwen/usage_record.jsonl"].map(isQwenFile)).toEqual([true, true, false, false, false]);
});
