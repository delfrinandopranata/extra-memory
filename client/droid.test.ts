import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { droidEvents, droidMeta, isDroidFile } from "./droid";

const META = { session: "s", parent: null, cwd: "/home/me/shop/api" };
const line = (role: string, content: unknown, rest: object = {}) => JSON.stringify({ type: "message", id: "m1", timestamp: "2026-01-01T00:00:00Z", message: { role, content, ...rest } });
const text = (value: string) => ({ type: "text", text: value });
let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-droid-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

test("the first line gives the session, its folder and what started it", async () => {
	const meta = async (content: string) => { await Bun.write(join(dir, "a.jsonl"), content); return await droidMeta(join(dir, "a.jsonl")); };
	expect(await meta('{"type":"session_start","id":"s","cwd":"/w"}\n{}\n')).toEqual({ session: "s", parent: null, cwd: "/w" });
	expect(await meta('{"type":"session_start","id":"s","callingSessionId":"p"}\n')).toEqual({ session: "s", parent: "p", cwd: null });
	for (const other of ["", '{"type":"session_start"', '{"type":"message","id":"s"}\n']) expect(await meta(other)).toBeNull();
	expect(await droidMeta(join(dir, "none"))).toBeNull();
});
test("prompts, replies and tool calls become events", () => {
	expect(droidEvents(line("user", [text("fix it")]), META)).toEqual([expect.objectContaining(
		{ uuid: "droid:m1:0", session_id: "s", ts: "2026-01-01T00:00:00Z", kind: "prompt", text: "fix it", project: "shop", cwd: "/home/me/shop/api", client: "droid" })]);
	expect(droidEvents(line("assistant", [{ type: "thinking", thinking: "hm" }, text("I look."), { type: "tool_use", name: "Execute", input: { command: "ls" } }]), META))
		.toMatchObject([{ uuid: "droid:m1:0", kind: "reply", text: "I look." }, { uuid: "droid:m1:1", kind: "tool", tool: "Execute", text: '{"command":"ls"}' }]);
});
test("what droid, hooks and tools add is left out", () => {
	for (const rest of [{ visibility: "llm_only" }, { visibility: "user_only" }, { systemNotice: true }]) expect(droidEvents(line("user", [text("x")], rest), META)).toEqual([]);
	expect(droidEvents(line("user", [text("<system-reminder>\ntools\n</system-reminder>")]), META)).toEqual([]);
	expect(droidEvents(line("user", [{ type: "tool_result", content: "secret" }]), META)).toEqual([]);
	expect(droidEvents('{"type":"agent_turn_outcome","turnId":"t"}', META)).toEqual([]);
});
test("a subagent's text is tool output of the session that started it", () => {
	const child = { ...META, session: "c", parent: "s" };
	for (const role of ["user", "assistant"]) expect(droidEvents(line(role, [text("look")]), child)).toMatchObject([{ session_id: "s", kind: "tool", tool: "subagent", text: "look" }]);
});
test("only its own session files are read as such", () => {
	expect(["/h/.factory/sessions/-h-shop/s.jsonl", "/h/.claude/projects/-h-shop/s.jsonl", "/h/.factory/history.jsonl"].map(isDroidFile)).toEqual([true, false, false]);
});
