import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPiFile, piEvents, piMeta } from "./pi";
import { extraMemory } from "./pi-extension";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-pi-")); });
afterAll(() => rm(dir, { recursive: true }));

const META = { session: "s", cwd: "/home/me/shop/api", client: "pi" as const, sub: false };
const line = (role: string, content: unknown, rest = {}) => piEvents(JSON.stringify({ type: "message", id: "a1", timestamp: "2026-01-01T00:00:00.000Z", message: { role, content }, ...rest }), META);
const text = (value: string) => ({ type: "text", text: value });

test("prompts, replies and tool calls become events, without thinking", () => {
	const at = Date.parse("2026-01-01T00:00:00Z");
	expect(line("user", "fix it")).toMatchObject([{ uuid: `pi:a1:${at}:0`, session_id: "s", ts: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", client: "pi" }]);
	expect(line("user", [text("fix"), { type: "image", data: "x" }, text("it")])).toMatchObject([{ text: "fix\nit" }]);
	expect(line("assistant", [{ type: "thinking", thinking: "hm" }, text("I look."), { type: "toolCall", name: "edit", arguments: { path: "/a" } }, { type: "toolCall", name: "bash" }])).toMatchObject([
		{ uuid: `pi:a1:${at}:0`, kind: "reply", text: "I look." }, { uuid: `pi:a1:${at}:1`, kind: "tool", tool: "edit", text: '{"path":"/a"}' }, { uuid: `pi:a1:${at}:2`, tool: "bash", text: "{}" }]);
});
test("a skill is stored as it was typed", () => {
	const skill = '<skill name="review" location="/s/SKILL.md">\nRead all of it.\n</skill>';
	expect(line("user", [text(skill)])).toMatchObject([{ text: "/skill:review" }]);
	expect(line("user", [text(`${skill}\n\nthe parser`)])).toMatchObject([{ text: "/skill:review the parser" }]);
});
test("what nobody typed is left out", () => {
	for (const role of ["system", "toolResult", "bashExecution", "compactionSummary"]) expect(line(role, [text("x")])).toEqual([]);
	expect(line("user", "x", { type: "custom_message" })).toEqual([]);
	expect(line("user", "")).toEqual([]);
	expect(line("user", "x", { timestamp: "?" })).toEqual([]);
});
test("a session file is known by its name, and its first line has the id and folder", async () => {
	const file = join(dir, "2026-12-31T20-03-32-418Z_01a2cdb3-57c1.jsonl");
	expect([file, "/h/.claude/projects/p/01a2cdb3-57c1.jsonl", "/h/.codex/sessions/2026/12/31/rollout-2026-12-31T20-03-32-01a2.jsonl"].map(isPiFile)).toEqual([true, false, false]);
	await Bun.write(file, '{"type":"session","version":3,"id":"s","cwd":"/home/me/shop/api"}\n');
	expect(await piMeta(file)).toEqual(META);
	await Bun.write(file, '{"type":"message"}\n');
	expect(await piMeta(file)).toBeNull();
});

test("Oh My Pi's files start with a title, and a subagent's file belongs to the session that started it", async () => {
	const main = join(dir, "2026-12-31T23-05-30-949Z_01a2ce59-f245.jsonl"), sub = join(dir, "2026-12-31T23-05-30-949Z_01a2ce59-f245", "Looker", "Deeper.jsonl");
	const head = (id: string) => `{"type":"title","v":1,"title":""}\n${JSON.stringify({ type: "session", version: 3, id, cwd: "/home/me/shop/api" })}\n`;
	await Bun.write(main, head("01a2ce59-f245"));
	await Bun.write(sub, head("other"));
	expect([main, sub].map(isPiFile)).toEqual([true, true]);
	const meta = { session: "01a2ce59-f245", cwd: "/home/me/shop/api", client: "omp" as const, sub: false };
	expect(await piMeta(main)).toEqual(meta);
	expect(await piMeta(sub)).toEqual({ ...meta, sub: true });
	await Bun.write(main, head("x").split("\n")[0]!);
	expect(await piMeta(main)).toBeNull(); // the second line is still to come
	const read = (entry: object, more = {}) => piEvents(JSON.stringify({ id: "a", timestamp: "2026-01-01T00:00:00Z", ...entry }), { ...meta, ...more }).map((e) => [e.client, e.kind, e.tool, e.text]);
	const said = (role: string, content: string, attribution?: string) => ({ type: "message", message: { role, content, attribution } });
	expect(read(said("user", "fix it", "user"))).toEqual([["omp", "prompt", null, "fix it"]]);
	expect(read(said("user", "go on", "agent"))).toEqual([]);
	expect(read(said("user", "Complete assignment thoroughly:\n\nlook", "agent"), { sub: true })).toEqual([["omp", "tool", "subagent", "look"]]);
	expect(read(said("assistant", "Slow."), { sub: true })).toEqual([["omp", "tool", "subagent", "Slow."]]);
	const skill = { type: "custom_message", customType: "skill-prompt", content: "all of it", attribution: "user", details: { name: "review", args: "the parser" } };
	expect(read(skill)).toEqual([["omp", "prompt", null, "/skill:review the parser"]]);
	expect(read({ ...skill, details: { ...skill.details, prompt: "please /skill:review" } })).toEqual([["omp", "prompt", null, "please /skill:review"]]);
	expect(read({ ...skill, attribution: "agent" })).toEqual([]);
});

test("the extension adds recent work to the first prompt, matches to every prompt, and stores a finished run", async () => {
	const hook = join(dir, "hook.ts"), calls = join(dir, "calls");
	await Bun.write(hook, `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ mode: process.argv[2], client: process.argv[4], ...JSON.parse(await Bun.stdin.text()) }) + "\\n");
if (process.argv[2] !== "stop") console.log("from " + process.argv[2]);`);
	const load = (options: object) => {
		const on: Record<string, (event: object, ctx: object) => Promise<any>> = {};
		extraMemory({ on: (name: string, handler: never) => { on[name] = handler; } } as never, options);
		return on;
	};
	const ctx = (file?: string) => ({ cwd: "/w", sessionManager: { getSessionId: () => "s", getSessionFile: () => file } });
	const on = load({ bun: process.execPath, hook }), ask = (event: object) => on.before_agent_start({ messageType: "user", prompt: "fix it", ...event }, ctx());
	expect(await ask({ messageType: "custom", prompt: undefined })).toBeUndefined();
	expect(await ask({})).toEqual({ message: { customType: "extra-memory", content: "from session-start\n\nfrom prompt", display: false } });
	expect((await ask({})).message.content).toBe("from prompt");
	await on.agent_settled({}, ctx()); // not kept in a file
	await on.agent_settled({}, ctx("/s.jsonl"));
	const all = (await Bun.file(calls).text()).trim().split("\n").map((l) => JSON.parse(l));
	expect(all.filter((c) => c.mode === "stop")).toEqual([{ mode: "stop", client: "pi", session_id: "s", cwd: "/w", transcript_path: "/s.jsonl" }]);
	const omp = load({ bun: process.execPath, hook, name: "omp" }), sub = ctx("/s/2026-12-31T23-05-30-949Z_s/Looker.jsonl");
	expect(await omp.before_agent_start!({ prompt: "look" }, sub)).toBeUndefined(); // a subagent gets nothing, but is stored
	await omp.agent_end!({}, sub);
	expect(JSON.parse((await Bun.file(calls).text()).trim().split("\n").at(-1)!)).toMatchObject({ mode: "stop", client: "omp" });
	expect((await omp.before_agent_start!({ prompt: "fix it" }, ctx("/s/2026-12-31T23-05-30-949Z_s.jsonl"))).message.content).toBe("from session-start\n\nfrom prompt");
	expect(await load({ bun: join(dir, "none"), hook }).before_agent_start({ prompt: "x" }, ctx())).toBeUndefined();
	await load({ bun: process.execPath, hook }).agent_settled({}, {}); // a broken call never breaks the session
});
