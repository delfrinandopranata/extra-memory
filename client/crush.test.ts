import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crushFileOf, crushFiles, crushMessages, isCrushFile } from "./crush";
import type { XmEvent } from "./events";
import { ingestCrush } from "./ingest";

const START = Date.parse("2026-12-01T10:00:00Z") / 1000, before = process.env.CRUSH_GLOBAL_DATA;
let dir: string, project: string, file: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const text = (value: string) => ({ type: "text", data: { text: value } });
function put(id: string, session: string, role: string, parts: object[], at: number, { finished = true, summary = 0, updated = at } = {}) {
	const db = new Database(file);
	db.query("INSERT OR REPLACE INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, session, role, JSON.stringify(parts), START + at, START + updated, role === "assistant" && finished ? START + at : null, summary);
	db.close();
}
beforeAll(async () => {
	process.env.CRUSH_GLOBAL_DATA = dir = await mkdtemp(join(tmpdir(), "xm-crush-"));
	project = join(dir, "work", "shop");
	file = join(project, ".crush", "crush.db");
	await mkdir(join(project, ".crush"), { recursive: true });
	await Bun.write(join(dir, "projects.json"), JSON.stringify({ projects: [{ path: project, data_dir: join(project, ".crush") }, { path: join(dir, "gone"), data_dir: join(dir, "gone", ".crush") }] }));
	const db = new Database(file, { create: true });
	db.run("CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT, channel TEXT)");
	db.run("CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT, parts TEXT, created_at INTEGER, updated_at INTEGER, finished_at INTEGER, is_summary_message INTEGER)");
	db.run("INSERT INTO sessions VALUES ('a', NULL, NULL), ('m$$c', 'a', NULL), ('hook', NULL, 'webhook'), ('hook$$c', 'hook', NULL)");
	db.close();
});
beforeEach(() => { received = []; });
afterAll(async () => {
	server.stop(true);
	if (before === undefined) delete process.env.CRUSH_GLOBAL_DATA; else process.env.CRUSH_GLOBAL_DATA = before;
	await rm(dir, { recursive: true, force: true });
});

test("prompts, replies and tool calls become events, in their order, with a subagent's as part of the session", () => {
	put("1", "a", "user", [text("fix it"), { type: "finish", data: {} }], 0);
	put("2", "a", "assistant", [{ type: "reasoning", data: { thinking: "hm" } }, text("I look."), { type: "tool_call", data: { name: "bash", input: '{"command":"ls"}' } }], 0);
	put("3", "a", "tool", [{ type: "tool_result", data: { content: "secret" } }], 0);
	put("4", "m$$c", "user", [text("look")], 5);
	put("5", "a", "assistant", [text("a summary")], 6, { summary: 1 });
	put("6", "hook", "user", [text("from a webhook")], 7);
	put("7", "hook$$c", "user", [text("its subagent")], 7);
	expect(crushMessages(file, 0).events).toMatchObject([
		{ uuid: "crush:1:0", session_id: "a", ts: "2026-12-01T10:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", cwd: project, client: "crush" },
		{ uuid: "crush:2:0", ts: "2026-12-01T10:00:00.001Z", kind: "reply", text: "I look." }, { uuid: "crush:2:1", kind: "tool", tool: "bash", text: '{"command":"ls"}' },
		{ uuid: "crush:4:0", session_id: "a", kind: "tool", tool: "subagent", text: "look" }]);
	expect(crushMessages(file, 0).events).toHaveLength(4);
});
test("an answer is sent once it is finished, and older messages are not sent again", async () => {
	const state = {};
	expect(await ingestCrush(config, file, state)).toBe(4);
	put("8", "a", "user", [text("second")], 7200);
	put("9", "a", "assistant", [text("half")], 7201, { finished: false });
	received = [];
	await ingestCrush(config, file, state);
	expect(received.map((e) => e.text)).toEqual(["fix it", "I look.", '{"command":"ls"}', "look", "second"]); // the last 10 minutes are read again, the answer is not there yet
	put("9", "a", "assistant", [text("whole")], 7201, { updated: 7300 });
	received = [];
	await ingestCrush(config, file, state);
	expect(received.map((e) => e.text)).toEqual(["second", "whole"]);
});
test("a database of an older version, without the newer columns, is read too", async () => {
	const old = join(dir, "crush.db"), db = new Database(old, { create: true });
	db.run("CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT)");
	db.run("CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT, parts TEXT, created_at INTEGER, updated_at INTEGER, finished_at INTEGER)");
	db.run("INSERT INTO sessions VALUES ('a', NULL)");
	db.query("INSERT INTO messages VALUES ('1', 'a', 'user', ?, 1, 1, NULL), ('2', 'a', 'user', 'broken', 1, 1, NULL)").run(JSON.stringify([text("old")]));
	db.close();
	expect(crushMessages(old, 0).events).toMatchObject([{ text: "old", cwd: null }]);
});
test("the databases are found through the list of projects", () => {
	expect(crushFiles(0)).toEqual([file]);
	expect(crushFiles(Date.now() + 60_000)).toEqual([]);
	expect(crushFileOf(join(project, "src"))).toBe(file);
	expect(crushFileOf(`${project}-2`)).toBeNull();
	expect(isCrushFile(file)).toBe(true);
});
