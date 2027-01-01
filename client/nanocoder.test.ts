import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nanocoderChanged, nanocoderEvents, nanocoderFiles, nanocoderSession, nanocoderSessions, nanocoderText, isNanocoderFile } from "./nanocoder";

const ID = "9ca94eab-57e2-4183-9cde-5f26fcf30fb8", OTHER = "62d4ecc4-6ec3-4318-9df5-09a9c2c6d6ab";
const saved = Date.parse("2026-12-01T10:05:00Z");
const call = (id: string, name: string, args: object) => ({ id, function: { name, arguments: args } });
const user = (content: string, id?: string) => ({ role: "user", content, ...(id ? { id } : {}) });
const reply = (content: string, ...tool_calls: object[]) => ({ role: "assistant", content, ...(tool_calls.length ? { tool_calls } : {}) });
const file = (messages: object[], more = {}) => JSON.stringify({ id: ID, createdAt: "2026-12-01T10:00:00.000Z", workingDirectory: "/home/me/shop", messages, ...more });
const TURN = "\n\n<turn-context>\n## CURRENT MODE: yolo\n</turn-context>";
const FULL = [user(`<hook-context>\nold work\n</hook-context>\n\nfix it${TURN}`, "ab12-prompt-1"), reply("Looking.", call("c1", "execute_bash", { command: "make" })),
	{ role: "tool", content: "secret output", tool_call_id: "c1" }, reply("Done."), user("thanks", "ab12-prompt-5"), reply("Done.")];
const short = (events: ReturnType<typeof nanocoderEvents>) => events.map((e) => [e.kind, e.tool, e.text]);

test("a session becomes prompts, replies and tool calls, in order", () => {
	const events = nanocoderEvents(file(FULL), saved);
	expect(short(events)).toEqual([["prompt", null, "fix it"], ["reply", null, "Looking."], ["tool", "execute_bash", '{"command":"make"}'], ["reply", null, "Done."], ["prompt", null, "thanks"], ["reply", null, "Done."]]);
	expect(events[0]).toMatchObject({ session_id: ID, client: "nanocoder", project: "shop", cwd: "/home/me/shop", ts: "2026-12-01T10:00:00.000Z" });
	expect(events.slice(1).map((e) => Date.parse(e.ts) - saved)).toEqual([-5, -4, -3, -2, -1]);
	expect(new Set(events.map((e) => e.uuid)).size).toBe(6);
});
test("an event keeps its id when the session grows, is shortened or splits", () => {
	const ids = (messages: object[], more = {}) => nanocoderEvents(file(messages, more), saved).map((e) => e.uuid);
	const all = ids(FULL);
	expect(ids(FULL.slice(0, 4))).toEqual(all.slice(0, 4));
	const summary = { role: "user", compactionSummary: true, content: "<conversation-summary>\nx\n</conversation-summary>" };
	expect(ids([summary, ...FULL.slice(1)])).toEqual(all.slice(1));
	expect(ids([summary, { ...FULL[1]!, content: "Look…", compacted: "default" }, ...FULL.slice(2)])).toEqual(all.slice(2));
	expect(ids(FULL, { id: OTHER, parentId: ID })).toEqual(all);
	expect(ids(FULL, { id: OTHER })).not.toContain(all[0]);
});
test("a one-off run has no ids for prompts, and a model can repeat those of its calls", () => {
	const events = nanocoderEvents(file([user("go on"), reply("", call("call_0", "read_file", { path: "a" })), reply("", call("call_0", "read_file", { path: "b" })), reply("Done."), user("go on"), reply("Done.")]), saved);
	expect(short(events).map(([kind]) => kind)).toEqual(["prompt", "tool", "tool", "reply", "prompt", "reply"]);
	expect(new Set(events.map((e) => e.uuid)).size).toBe(6);
});
test("only what the user typed is a prompt", () => {
	const events = nanocoderEvents(file([user("Bash command output:\n```\n$ git status\nclean\n```"), { ...user("Go on."), synthetic: true }, { ...reply("Session saved"), displayOnly: true },
		user("The plan above is approved. Proceed with implementing it now."), user("Automatic diagnostics after the recent edits found issues.\nx"), user(TURN.trim())]), saved);
	expect(short(events)).toEqual([["tool", "execute_bash", '{"command":"git status"}']]);
	expect(nanocoderText(`[Active file: a.ts]\n\nwhy <turn-context> here?${TURN}${TURN}`)).toBe("why <turn-context> here?");
	expect(nanocoderEvents('{"id":"x"}', saved)).toEqual([]);
});

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-nanocoder-")); });
afterAll(() => rm(dir, { recursive: true }));
test("a hook finds its session by the ids of the prompts in it", async () => {
	expect(nanocoderChanged(dir)).toBeNull();
	await Bun.write(join(dir, `${ID}.json`), file(FULL));
	await Bun.write(join(dir, `${OTHER}.json`), file([user("x", "ff00-prompt-1")], { id: OTHER }));
	await Bun.write(join(dir, "sessions.json"), "[]");
	await utimes(join(dir, `${OTHER}.json`), new Date(saved), new Date(saved));
	expect(nanocoderFiles(0, dir)).toHaveLength(2);
	expect(nanocoderFiles(saved + 1, dir)).toEqual([join(dir, `${ID}.json`)]);
	expect([nanocoderSession("ab12", dir), nanocoderSession("ff00", dir), nanocoderSession(ID, dir), nanocoderSession("nope", dir), nanocoderSession("", dir)]).toEqual([ID, OTHER, ID, null, null]);
	expect([isNanocoderFile(join(dir, `${ID}.json`), dir), isNanocoderFile(join(dir, "sessions.json"), dir), isNanocoderFile(`/x/${ID}.json`, dir)]).toEqual([true, false, false]);
});
test("its settings can name another folder for sessions", async () => {
	const { NANOCODER_CONFIG_DIR, NANOCODER_DATA_DIR } = process.env;
	Object.assign(process.env, { NANOCODER_CONFIG_DIR: join(dir, "config"), NANOCODER_DATA_DIR: "/data" });
	try {
		expect(nanocoderSessions("/home/me")).toBe("/data/sessions");
		await Bun.write(join(dir, "config", "agents.config.json"), '{"nanocoder":{"sessions":{"directory":"~/chats"}}}');
		expect(nanocoderSessions("/home/me")).toBe("/home/me/chats");
	} finally {
		for (const [name, value] of Object.entries({ NANOCODER_CONFIG_DIR, NANOCODER_DATA_DIR })) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
	}
});
