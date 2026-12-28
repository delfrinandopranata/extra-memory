import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stateDir } from "./common";
import { output } from "./hook";
import { geminiEvents, putInOutbox, sendOutbox } from "./outbox";

const turn = { session_id: "s", cwd: "/home/me/shop", timestamp: "2026-01-01T00:00:00.000Z", prompt: "<hook_context>old</hook_context>\n\nhi", prompt_response: "hello" };

test("a Gemini turn is a prompt, then a reply, without the text of our own hooks", () => {
	expect(geminiEvents(turn)).toMatchObject([{ kind: "prompt", text: "hi", ts: "2025-12-31T23:59:59.999Z", project: "shop" }, { kind: "reply", text: "hello" }]);
	expect(geminiEvents({ ...turn, prompt_response: "" })).toHaveLength(1);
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
test("each tool gets the output it can read", () => {
	expect(output("claude-code", "stop", "Stop", null)).toBeNull();
	expect(output("codex", "stop", "Stop", null)).toBe("{}");
	expect(output("codex", "prompt", "UserPromptSubmit", "x")).toBe("x");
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
