import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { XmEvent } from "./events";
import { gooseDb, gooseFiles, gooseId, gooseMessages, gooseOwnId, isGooseFile } from "./goose";
import { ingestGoose } from "./ingest";

const START = Date.parse("2026-12-01T10:00:00Z") / 1000, before = process.env.GOOSE_PATH_ROOT;
const sql = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
let dir: string, file: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const text = (value: string) => ({ type: "text", text: value });
const call = (id: string, name: string, args: object) => ({ type: "toolRequest", id, toolCall: { status: "success", value: { name, arguments: args } } });
function put(id: string, session: string, role: string, content: object[], at: number, metadata: object = { userVisible: true }) {
	const db = new Database(file);
	db.query("INSERT INTO messages (message_id, session_id, role, content_json, created_timestamp, timestamp, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.run(id, session, role, JSON.stringify(content), START + at, sql(START + at), JSON.stringify(metadata));
	db.close();
}
const ID = gooseId("20261201_1", sql(START));
beforeAll(async () => {
	process.env.GOOSE_PATH_ROOT = dir = await mkdtemp(join(tmpdir(), "xm-goose-"));
	file = gooseDb();
	await mkdir(join(dir, "data", "sessions"), { recursive: true });
	const db = new Database(file, { create: true });
	db.run("CREATE TABLE sessions (id TEXT PRIMARY KEY, session_type TEXT, working_dir TEXT, created_at TIMESTAMP, parent_session_id TEXT)");
	db.run("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT, session_id TEXT, role TEXT, content_json TEXT, created_timestamp INTEGER, timestamp TIMESTAMP, metadata_json TEXT)");
	const add = db.query("INSERT INTO sessions VALUES (?, ?, ?, ?, ?)");
	for (const [n, type, parent] of [[1, "user", null], [2, "sub_agent", "20261201_1"], [3, "sub_agent", "20261201_2"], [4, "hidden", null], [5, "gateway", null], [6, "sub_agent", "20261201_5"], [7, "sub_agent", null]] as const)
		add.run(`20261201_${n}`, type, "/w/shop", sql(START), parent);
	db.close();
});
beforeEach(() => { received = []; });
afterAll(async () => {
	server.stop(true);
	if (before === undefined) delete process.env.GOOSE_PATH_ROOT; else process.env.GOOSE_PATH_ROOT = before;
	await rm(dir, { recursive: true, force: true });
});

test("prompts, replies and tool calls become events, in their order, with a subagent's as part of the session", () => {
	put("m1", "20261201_1", "user", [text("fix it")], 0);
	put("m2", "20261201_1", "user", [text("<turn-context>now</turn-context>")], 0, { userVisible: false });
	put("m3", "20261201_1", "assistant", [{ type: "thinking", thinking: "hm" }, text("I look."), call("c1", "shell", { command: "ls" })], 0);
	put("m4", "20261201_1", "user", [{ type: "toolResponse", id: "c1", toolResult: { value: "secret" } }], 0);
	put("m5", "20261201_2", "user", [text("Subagent ID: 20261201_2\n\nlook")], 5);
	put("m6", "20261201_3", "assistant", [text("deeper")], 6);
	for (const n of [4, 5, 6, 7]) put(`x${n}`, `20261201_${n}`, "user", [text("not mine")], 7);
	const { events, newest } = gooseMessages(file, 0);
	expect(events).toMatchObject([
		{ session_id: ID, ts: "2026-12-01T10:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", cwd: "/w/shop", client: "goose" },
		{ ts: "2026-12-01T10:00:00.002Z", kind: "reply", text: "I look." }, { kind: "tool", tool: "shell", text: '{"command":"ls"}' },
		{ session_id: ID, kind: "tool", tool: "subagent", text: "look" }, { session_id: ID, kind: "tool", tool: "subagent", text: "deeper" }]);
	expect(events).toHaveLength(5);
	expect(newest).toBe((START + 7) * 1000);
});
test("only new messages are sent again, and ids stay when goose writes the messages anew", async () => {
	const state = {};
	expect(await ingestGoose(config, file, state)).toBe(5);
	const ids = received.map((e) => e.uuid);
	expect(new Set(ids).size).toBe(5);
	const db = new Database(file);
	db.run("CREATE TEMP TABLE old AS SELECT * FROM messages");
	db.run("DELETE FROM messages");
	db.run("INSERT INTO messages (message_id, session_id, role, content_json, created_timestamp, timestamp, metadata_json) SELECT message_id, session_id, role, content_json, created_timestamp, timestamp, metadata_json FROM old ORDER BY id");
	db.close();
	expect(gooseMessages(file, 0).events.map((e) => e.uuid)).toEqual(ids);
	put("m8", "20261201_1", "user", [text("second")], 7200);
	for (const at of [7201, 7202]) put("same", "20261201_1", "assistant", [text("Done.")], at);
	expect(new Set(gooseMessages(file, 0).events.map((e) => e.uuid)).size).toBe(8);
	received = [];
	await ingestGoose(config, file, state);
	await ingestGoose(config, file, state);
	expect(received.slice(-3).map((e) => e.text)).toEqual(["second", "Done.", "Done."]);
	expect(received.filter((e) => e.text === "fix it")).toHaveLength(1); // the last 10 minutes are read again
});
test("two machines have other ids for the first session of a day, and goose's own id comes back", () => {
	expect(ID).toMatch(/^20261201_1-[0-9a-f]{8}$/);
	expect(gooseId("20261201_1", sql(START + 1))).not.toBe(ID);
	expect(gooseOwnId(ID)).toBe("20261201_1");
});
test("a database of an older version, without the newer columns, is read too", () => {
	const old = join(dir, "sessions.db"), db = new Database(old, { create: true });
	db.run("CREATE TABLE sessions (id TEXT PRIMARY KEY, working_dir TEXT, created_at TIMESTAMP)");
	db.run("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content_json TEXT, created_timestamp INTEGER, timestamp TIMESTAMP)");
	db.query("INSERT INTO sessions VALUES ('a', '/w/shop', ?)").run(sql(START));
	db.query("INSERT INTO messages VALUES (1, 'a', 'user', ?, 1, '2026-12-01 10:00:00'), (2, 'a', 'user', 'broken', 1, '2026-12-01 10:00:00')").run(JSON.stringify([text("old")]));
	db.close();
	expect(gooseMessages(old, 0).events).toMatchObject([{ text: "old", kind: "prompt" }]);
});
test("the database is found when it changed", () => {
	expect(gooseFiles(0)).toEqual([file]);
	expect(gooseFiles(Date.now() + 60_000)).toEqual([]);
	expect(isGooseFile(file)).toBe(true);
});
