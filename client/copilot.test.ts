import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copilotEvents, copilotMeta, isCopilotFile } from "./copilot";

const meta = { session: "s", cwd: "/home/me/shop/api" };
const line = (type: string, data: object, rest: object = {}) => JSON.stringify({ type, data, id: "e1", timestamp: "2026-01-01T00:00:00Z", ...rest });

test("prompts, replies and tool calls become events with the ids of the file", () => {
	expect(copilotEvents(line("user.message", { content: "fix it", transformedContent: "<x>fix it" }), meta))
		.toMatchObject([{ uuid: "copilot:e1:0", session_id: "s", kind: "prompt", text: "fix it", project: "shop", client: "copilot" }]);
	expect(copilotEvents(line("assistant.message", { content: "done", toolRequests: [{ name: "bash", arguments: { command: "ls" } }, { name: "apply_patch", arguments: "*** Begin" }] }), meta))
		.toMatchObject([{ kind: "reply", text: "done" }, { uuid: "copilot:e1:1", kind: "tool", tool: "bash", text: '{"command":"ls"}' }, { tool: "apply_patch", text: "*** Begin" }]);
	expect(copilotEvents(line("assistant.message", { content: "", toolRequests: [] }), meta)).toEqual([]);
});
test("text that Copilot adds, replayed lines and other lines are left out", () => {
	expect(copilotEvents(line("user.message", { content: "skill text", source: "skill-pdf" }), meta)).toEqual([]);
	expect(copilotEvents(line("user.message", { content: "go on", isAutopilotContinuation: true }), meta)).toEqual([]);
	expect(copilotEvents(line("user.message", { content: "again" }, { checkpoint: true }), meta)).toEqual([]);
	expect(copilotEvents(line("system.message", { content: "rules" }), meta)).toEqual([]);
});
test("a subagent's text is tool output", () => {
	for (const raw of [line("assistant.message", { content: "found" }, { agentId: "a" }), line("user.message", { content: "look", source: "agent-1" })]) {
		expect(copilotEvents(raw, meta)).toMatchObject([{ kind: "tool", tool: "subagent" }]);
	}
});
test("the session comes from the first line", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-copilot-"));
	const file = join(dir, "session-state", "a", "events.jsonl");
	expect([isCopilotFile(file), isCopilotFile("/x/events.jsonl")]).toEqual([true, false]);
	await Bun.write(file, `${line("session.start", { sessionId: "a", context: { cwd: "/x" } })}\n`);
	expect(await copilotMeta(file)).toEqual({ session: "a", cwd: "/x" });
	await Bun.write(file, '{"type":"session.start"');
	expect(await copilotMeta(file)).toBeNull();
	await rm(dir, { recursive: true });
});
