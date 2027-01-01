import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtraMemory } from "./opencode";
import { opencodeEvents } from "./outbox";

let dir: string, hook: string;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-opencode-"));
	hook = join(dir, "hook.ts");
	// Stands in for hook.ts: writes down its input, and answers with its mode.
	await Bun.write(hook, `import { appendFileSync } from "node:fs";
const input = JSON.parse(await Bun.stdin.text());
appendFileSync(${JSON.stringify(join(dir, "calls"))}, JSON.stringify({ mode: process.argv[2], client: process.argv[4], ...input }) + "\\n");
console.log(process.argv[2] === "stop" ? "{}" : "from " + process.argv[2]);`);
});
afterAll(() => rm(dir, { recursive: true }));
const calls = async () => (await Bun.file(join(dir, "calls")).text()).trim().split("\n").map((line) => JSON.parse(line));

const message = (id: string, role: string, ...parts: object[]) => ({ info: { id, role, time: { created: 1_700_000_000_000 } }, parts: parts.map((p, i) => ({ id: `prt_${id}${i}`, ...p })) });
const text = (value: string, rest: object = {}) => ({ type: "text", text: value, ...rest });

test("the first prompt gets the project's recent work, later ones only what matches, and a finished turn is stored once", async () => {
	const messages = [message("a", "user", text("hi")), message("b", "assistant", text("hello"))];
	const client = { session: { get: async () => ({ data: { id: "s", directory: "/w" } }), messages: async () => ({ data: messages }) } };
	const plugin = await ExtraMemory({ client, directory: "/w" } as never, { bun: process.execPath, hook });
	const idle = () => plugin.event({ event: { type: "session.idle", properties: { sessionID: "s" } } });
	const ask = async (id: string) => {
		const parts = [{ id: `prt_${id}`, type: "text", text: "fix it" }];
		await plugin["chat.message"]({ sessionID: "s" }, { message: { id }, parts });
		return parts;
	};
	await plugin.event({ event: { type: "session.created", properties: { info: { id: "s" } } } });
	expect((await ask("m1"))[1]).toEqual({ id: "prt_m1x", sessionID: "s", messageID: "m1", type: "text", text: "from session-start\n\nfrom prompt", synthetic: true } as never);
	expect((await ask("m2"))[1]).toMatchObject({ text: "from prompt" });
	await idle();
	await idle();
	messages.push(message("c", "user", text("more")));
	await idle();
	const stops = (await calls()).filter((c) => c.mode === "stop");
	expect(stops.map((c) => [c.client, c.session_id, c.cwd, c.messages.length])).toEqual([["opencode", "s", "/w", 2], ["opencode", "s", "/w", 1]]);
});
test("a missing Bun or a failing opencode call never breaks the session", async () => {
	const client = { session: { get: async () => { throw new Error("no"); }, messages: async () => ({}) } };
	const plugin = await ExtraMemory({ client, directory: "/w" } as never, { bun: join(dir, "none"), hook });
	const parts = [{ id: "p", type: "text", text: "fix it" }];
	await plugin["chat.message"]({ sessionID: "s" }, { message: { id: "m" }, parts });
	expect(parts).toHaveLength(1);
	await plugin.event({ event: { type: "session.idle", properties: { sessionID: "s" } } });
});
test("messages become events, without the text that opencode adds", () => {
	const messages = [
		message("a", "user", text("fix it"), text("memory", { synthetic: true })),
		message("b", "assistant", { type: "step-start" }, text("done", { time: { start: 1_700_000_001_000 } }), { type: "tool", tool: "bash", state: { input: { command: "ls" }, time: { start: 1_700_000_002_000 } } }),
		{ ...message("c", "assistant", text("summary")), info: { role: "assistant", summary: true, time: { created: 1 } } },
	] as never;
	expect(opencodeEvents({ session_id: "s", cwd: "/home/me/shop", messages })).toMatchObject([
		{ uuid: "opencode:prt_a0", session_id: "s", kind: "prompt", text: "fix it", project: "shop", client: "opencode" },
		{ kind: "reply", text: "done", ts: "2023-11-14T22:13:21.000Z" },
		{ kind: "tool", tool: "bash", text: '{"command":"ls"}', ts: "2023-11-14T22:13:22.000Z" }]);
	expect(opencodeEvents({ session_id: "child", parent_id: "s", cwd: "/x", messages })).toMatchObject([
		{ session_id: "s", kind: "tool", tool: "subagent" }, { session_id: "s", tool: "subagent" }, { session_id: "s", tool: "bash" }]);
});
test("an answer brings its tokens, and a fork of the session the same id for them", () => {
	const answer = (id: string) => ({ ...message(id, "assistant", text("done")), info: { id, role: "assistant", modelID: "m", time: { created: 1000, completed: 2000 }, tokens: { input: 40, output: 5, reasoning: 2, cache: { read: 60, write: 0 } } } });
	const of = (session_id: string, id: string) => opencodeEvents({ session_id, cwd: "/x", messages: [answer(id)] as never })[0]!.tokens;
	expect(of("s", "a")).toEqual([{ uuid: "opencode:1000:2000", ts: "1970-01-01T00:00:01.000Z", model: "m", input: 40, output: 7, cache_read: 60, cache_write: 0 }]);
	expect(of("fork", "b")).toEqual(of("s", "a"));
});
test("Kilo Code uses the same plugin under its own name", async () => {
	const client = { session: { get: async () => ({ data: { id: "k", directory: "/w" } }), messages: async () => ({ data: [message("k", "user", text("hi"))] }) } };
	const plugin = await ExtraMemory({ client, directory: "/w" } as never, { bun: process.execPath, hook, name: "kilo" });
	await plugin.event({ event: { type: "session.idle", properties: { sessionID: "k" } } });
	const last = (await calls()).at(-1);
	expect(last).toMatchObject({ mode: "stop", client: "kilo", session_id: "k" });
	expect(opencodeEvents(last, "kilo")).toMatchObject([{ uuid: "kilo:prt_k0", client: "kilo", kind: "prompt", text: "hi" }]);
});
