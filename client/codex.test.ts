import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexEvents, codexMeta, interpreterSessions, isCodexFile } from "./codex";

const meta = { session: "s", cwd: "/home/me/shop/api", subagent: false, client: "codex" as const };
const item = (payload: object) => JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "response_item", payload });
const message = (role: string, ...texts: string[]) =>
	item({ type: "message", role, content: texts.map((text) => ({ type: role === "assistant" ? "output_text" : "input_text", text })) });

test("prompts, replies and tool calls become events with a stable id", () => {
	const [prompt] = codexEvents(message("user", "fix it"), meta);
	expect(prompt).toMatchObject({ session_id: "s", kind: "prompt", text: "fix it", project: "shop", client: "codex" });
	expect(prompt.uuid.length).toBeLessThanOrEqual(100);
	expect(codexEvents(message("user", "fix it"), meta)[0].uuid).toBe(prompt.uuid);
	expect(codexEvents(message("user", "fix it"), { ...meta, session: "t" })[0].uuid).not.toBe(prompt.uuid);
	expect(codexEvents(message("assistant", "done"), meta)).toMatchObject([{ kind: "reply", text: "done" }]);
	expect(codexEvents(item({ type: "function_call", name: "exec", arguments: '{"cmd":"ls"}' }), meta)).toMatchObject([{ kind: "tool", tool: "exec", text: '{"cmd":"ls"}' }]);
	expect(codexEvents(item({ type: "local_shell_call", action: { command: ["ls"] } }), meta)).toMatchObject([{ tool: "shell", text: '{"command":["ls"]}' }]);
});
test("text that Codex adds, and lines that repeat a message, are left out", () => {
	expect(codexEvents(message("user", "<environment_context>\n<cwd>/x</cwd></environment_context>"), meta)).toEqual([]);
	expect(codexEvents(message("user", "# AGENTS.md instructions for /x\n...", "hello"), meta)).toMatchObject([{ text: "hello" }]);
	expect(codexEvents(message("developer", "rules"), meta)).toEqual([]);
	expect(codexEvents(JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "event_msg", payload: { type: "item_completed" } }), meta)).toEqual([]);
});
test("a subagent's text is tool output", () => {
	expect(codexEvents(message("user", "go"), { ...meta, subagent: true })).toMatchObject([{ kind: "tool", tool: "subagent" }]);
});
test("the session comes from the first line", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-codex-"));
	const file = join(dir, "rollout-1.jsonl");
	expect([isCodexFile(file), isCodexFile("/x/0b9c.jsonl")]).toEqual([true, false]);
	await Bun.write(file, `${JSON.stringify({ type: "session_meta", payload: { id: "a", session_id: "parent", cwd: "/x", source: { subagent: "review" } } })}\n`);
	expect(await codexMeta(file)).toEqual({ session: "a", cwd: "/x", subagent: true, client: "codex" });
	const before = process.env.INTERPRETER_HOME;
	process.env.INTERPRETER_HOME = dir; // Open Interpreter writes the same files in its own folder
	const own = join(interpreterSessions(), "2026/01/01/rollout-1.jsonl");
	await Bun.write(own, Bun.file(file));
	const meta = await codexMeta(own);
	expect(meta).toMatchObject({ session: "a", client: "interpreter" });
	expect(codexEvents(message("user", "go"), { ...meta!, subagent: false })).toMatchObject([{ client: "interpreter", uuid: expect.stringMatching(/^interpreter:/) }]);
	expect((await codexMeta(file))!.client).toBe("codex");
	if (before === undefined) delete process.env.INTERPRETER_HOME; else process.env.INTERPRETER_HOME = before;
	await Bun.write(file, '{"type":"session_meta"');
	expect(await codexMeta(file)).toBeNull();
	await rm(dir, { recursive: true });
});
