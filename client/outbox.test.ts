import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stateDir } from "./common";
import { output } from "./hook";
import { cursorEvents, geminiEvents, putInOutbox, sendOutbox } from "./outbox";

const turn = { session_id: "s", cwd: "/home/me/shop", timestamp: "2026-01-01T00:00:00.000Z", prompt: "<hook_context>old</hook_context>\n\nhi", prompt_response: "hello" };

test("a Gemini turn is a prompt, then a reply, without the text of our own hooks", () => {
	expect(geminiEvents(turn)).toMatchObject([{ kind: "prompt", text: "hi", ts: "2025-12-31T23:59:59.999Z", project: "shop" }, { kind: "reply", text: "hello" }]);
	expect(geminiEvents({ ...turn, prompt_response: "" })).toHaveLength(1);
});
test("a Gemini turn has its own tool calls from the session file, once each and between prompt and reply", () => {
	const call = (id: string, status: string) => ({ id, name: "read_file", args: { file_path: `${id}.txt` }, status, timestamp: "2025-12-31T23:59:50.000Z" });
	const transcript = [{ sessionId: "s" }, { type: "user", timestamp: "2025-12-31T23:00:00Z", content: [{ text: "before" }] }, { type: "gemini", toolCalls: [call("old", "success")] },
		{ type: "user", timestamp: "2025-12-31T23:59:40Z", content: [{ text: "hi" }] }, { type: "gemini", content: "", toolCalls: [call("a", "scheduled")] }, { $set: {} },
		{ type: "gemini", content: "", toolCalls: [call("a", "success")] }, { type: "user", timestamp: "2025-12-31T23:59:55Z", content: [{ functionResponse: { id: "a" } }] }]
		.map((line) => JSON.stringify(line)).join("\n");
	const events = geminiEvents(turn, `${transcript}\n{"type":"us`);
	expect(events).toMatchObject([{ kind: "prompt", ts: "2025-12-31T23:59:40.000Z" }, { kind: "tool", tool: "read_file", text: '{"file_path":"a.txt"}', uuid: "gemini:s:a", ts: "2025-12-31T23:59:50.000Z" }, { kind: "reply" }]);
	// The key of a prompt does not depend on the file, so a turn sent twice is stored once.
	expect(events[0].uuid).toBe(geminiEvents(turn)[0].uuid);
});
test("a Gemini turn brings the tokens of its own answers, once each", () => {
	const answer = (id: string, input: number) => ({ id, timestamp: "2025-12-31T23:59:50.000Z", type: "gemini", content: "hello", tokens: { input, output: 5, cached: 60, thoughts: 2, tool: 0, total: 107 }, model: "gemini-3-pro" });
	const user = (text: string) => ({ id: text, timestamp: "2025-12-31T23:59:40.000Z", type: "user", content: [{ text }] });
	const events = geminiEvents(turn, [user("before"), answer("old", 100), user("hi"), answer("a", 100), answer("a", 100), answer("b", 70)].map((line) => JSON.stringify(line)).join("\n"));
	expect(events.map((e) => e.tokens?.map((t) => [t.uuid, t.input, t.output]))).toEqual([undefined, [["gemini:a", 40, 7], ["gemini:b", 10, 7]]]);
});
test("events wait in the outbox until the API has them", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-outbox-"));
	const bodies: any[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) { bodies.push(await req.json()); return Response.json({ inserted: 2 }); } });
	await putInOutbox(geminiEvents(turn), dir);
	await expect(sendOutbox({ url: "http://127.0.0.1:1", token: "t" }, dir)).rejects.toThrow();
	expect(await readdir(dir)).toHaveLength(1);
	expect(await sendOutbox({ url: `http://127.0.0.1:${server.port}`, token: "t" }, dir)).toBe(2);
	expect(await readdir(dir)).toEqual([]);
	expect(bodies[0].own).toBe(true);
	await server.stop(true);
	await rm(dir, { recursive: true });
});
test("a file with many events, a wrong event or no list does not hold up the outbox", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-outbox-"));
	const sizes: number[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) { const { events } = await req.json() as any; sizes.push(events.length); return Response.json({ inserted: events.length }); } });
	const [event] = geminiEvents(turn);
	await Bun.write(join(dir, "0.json"), "{}");
	await putInOutbox([{ ...event, ts: "1" }, { ...event, session_id: "" }], dir);
	// opencode sends a session from its start after a restart.
	await putInOutbox([...Array.from({ length: 2500 }, (_, n) => ({ ...event, uuid: `u${n}` })), { ...event, ts: "never" }], dir);
	expect(await sendOutbox({ url: `http://127.0.0.1:${server.port}`, token: "t" }, dir)).toBe(2500);
	expect(sizes).toEqual([1000, 1000, 500]);
	expect(await readdir(dir)).toEqual(["0.json"]);
	await server.stop(true);
	await rm(dir, { recursive: true });
});
test("each tool gets the output it can read", () => {
	expect(output("claude-code", "stop", "Stop", null)).toBeNull();
	expect(output("codex", "stop", "Stop", null)).toBe("{}");
	expect(output("codex", "prompt", "UserPromptSubmit", "x")).toBe("x");
	expect(output("kimi", "stop", "Stop", null)).toBeNull();
	expect(JSON.parse(output("kimi", "session-start", "SessionStart", "x")!).hookSpecificOutput).toEqual({ hookEventName: "SessionStart", additionalContext: "x" });
	expect(output("codebuddy", "prompt", "UserPromptSubmit", "x")).toBe("x");
	expect(output("droid", "prompt", "UserPromptSubmit", "x")).toBe("x");
	expect(output("cline", "prompt", undefined, "x")).toBe("x");
	expect(output("openclaw", "prompt", undefined, "x")).toBe("x");
	expect(output("vibe", "prompt", "pre_agent", null)).toBeNull();
	expect(JSON.parse(output("vibe", "prompt", "pre_agent", "x")!)).toEqual({ hook_specific_output: { additional_context: "x" } });
	expect(output("gemini", "prompt", "BeforeAgent", null)).toBe("{}");
	expect(JSON.parse(output("gemini", "prompt", "BeforeAgent", "x")!).hookSpecificOutput).toEqual({ hookEventName: "BeforeAgent", additionalContext: "x" });
});
test("the folder of claude-extra-mem is used until its config has been copied", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-home-"));
	expect(stateDir(home)).toBe(join(home, ".extra-memory"));
	await Bun.write(join(home, ".claude-extra-mem/client.json"), "{}");
	expect(stateDir(home)).toBe(join(home, ".claude-extra-mem"));
	await Bun.write(join(home, ".extra-memory/client.json"), "{}");
	expect(stateDir(home)).toBe(join(home, ".extra-memory"));
	await rm(home, { recursive: true });
});
test("Cursor's prompt and reply become one event each", () => {
	const base = { conversation_id: "c", generation_id: "g", workspace_roots: ["/home/me/shop"] };
	const [prompt] = cursorEvents({ ...base, hook_event_name: "beforeSubmitPrompt", prompt: "fix it" });
	expect(prompt).toMatchObject({ session_id: "c", kind: "prompt", text: "fix it", project: "shop", client: "cursor" });
	expect(cursorEvents({ ...base, hook_event_name: "beforeSubmitPrompt", prompt: "fix it" })[0].uuid).toBe(prompt.uuid);
	expect(cursorEvents({ ...base, hook_event_name: "afterAgentResponse", text: "done" })).toMatchObject([{ kind: "reply", text: "done" }]);
	expect(cursorEvents({ ...base, hook_event_name: "stop" })).toEqual([]);
	expect(cursorEvents({ ...base, hook_event_name: "beforeSubmitPrompt", prompt: " " })).toEqual([]);
});
