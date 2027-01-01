import { Database } from "bun:sqlite";
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokenCount } from "../server/event";
import type { XmEvent } from "./events";
import { hermesFiles, hermesMessages, isHermesFile, isLocalHermes } from "./hermes";
import { ingestHermes } from "./ingest";

const START = Date.parse("2026-12-01T10:00:00Z") / 1000, before = process.env.HERMES_HOME;
let dir: string, file: string, received: XmEvent[] = [], counts: TokenCount[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	const body = (await req.json()) as { events?: XmEvent[]; counts?: TokenCount[] };
	received.push(...body.events ?? []);
	counts.push(...body.counts ?? []);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const change = (use: (db: Database) => void) => { const db = new Database(file); use(db); db.close(); };
const put = (session: string, role: string, content: string | null, at: number, calls: [string, object][] = []) => change((db) => db.query("INSERT INTO messages (session_id, role, content, tool_calls, timestamp) VALUES (?, ?, ?, ?, ?)")
	.run(session, role, content, calls.length > 0 ? JSON.stringify(calls.map(([name, args], i) => ({ id: `c${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } }))) : null, START + at));
const session = (id: string, source: string, parent: string | null = null, cwd: string | null = "/w/shop") => change((db) => db.query("INSERT INTO sessions VALUES (?, ?, ?, ?)").run(id, source, parent, cwd));
const said = (since = 0) => hermesMessages(file, since).events.map(({ session_id, text }) => `${session_id} ${text}`);
const SUMMARY = "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted into the summary below.";

const clean = () => dir ? rm(dir, { recursive: true, force: true }) : undefined;
beforeEach(async () => {
	await clean();
	process.env.HERMES_HOME = dir = await mkdtemp(join(tmpdir(), "xm-hermes-"));
	file = join(dir, "state.db");
	received = []; counts = [];
	const db = new Database(file, { create: true });
	db.run("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, parent_session_id TEXT, cwd TEXT)");
	db.run("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, timestamp REAL)");
	db.close();
});
afterAll(async () => {
	server.stop(true);
	if (before === undefined) delete process.env.HERMES_HOME; else process.env.HERMES_HOME = before;
	await clean();
});

test("prompts, replies and tool calls become events, with a subagent's as part of the session", () => {
	session("s1", "cli"); session("a1", "subagent", "s1", null); session("a2", "subagent", "a1", null);
	put("s1", "user", "fix it", 0);
	put("s1", "assistant", "I look.", 1, [["terminal", { command: "ls" }], ["patch", { path: "a" }]]);
	put("s1", "tool", "secret", 2);
	put("a1", "user", "look", 3);
	put("a2", "assistant", "deeper", 4);
	put("s1", "user", `\0json:${JSON.stringify([{ type: "text", text: "see this" }, { type: "image_url", image_url: { url: "data:x" } }])}`, 5);
	const { events, newest } = hermesMessages(file, 0);
	expect(events).toMatchObject([
		{ session_id: "s1", ts: "2026-12-01T10:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", cwd: "/w/shop", client: "hermes" },
		{ kind: "reply", text: "I look." }, { kind: "tool", tool: "terminal", text: '{"command":"ls"}' }, { kind: "tool", tool: "patch", text: '{"path":"a"}' },
		{ kind: "prompt", text: "see this" }, { session_id: "s1", kind: "tool", tool: "subagent", text: "look", cwd: "/w/shop" }, { session_id: "s1", kind: "tool", tool: "subagent", text: "deeper" }]);
	expect(events).toHaveLength(7);
	expect(new Set(events.map((e) => e.uuid)).size).toBe(7);
	expect(newest).toBe((START + 5) * 1000);
});
test("chats in a messenger, scheduled runs and those of other programs are not stored", () => {
	for (const source of ["telegram", "cron", "api_server", "my-script", ""]) { session(source, source); put(source, "user", "not mine", 1); session(`${source}-sub`, "subagent", source); put(`${source}-sub`, "user", "not mine", 1); }
	session("orphan", "subagent", "gone"); put("orphan", "user", "not mine", 1);
	expect(said()).toEqual([]);
	expect(["cli", "tui", "desktop", "acp", "subagent", "telegram"].filter(isLocalHermes)).toEqual(["cli", "tui", "desktop", "acp"]);
});
test("a session that was shortened, also twice, is stored once, and a word that was said again counts", () => {
	session("s1", "cli");
	const talk = ["one", "two", "three", "yes", "four"];
	talk.forEach((t, i) => { put("s1", "user", t, i * 10); put("s1", "assistant", `re ${t}`, i * 10 + 1); });
	const copies = (at: number, texts: [string, string][]) => texts.forEach(([role, t], i) => put("s1", role, t, at + i / 1e6));
	copies(50, [["user", "one"], ["assistant", "re one"], ["user", "two"], ["assistant", SUMMARY], ["user", "yes"], ["assistant", "re yes"], ["user", "four"], ["assistant", "re four"]]);
	put("s1", "user", "yes", 53); put("s1", "assistant", "re yes", 54);
	copies(60, [["user", "one"], ["assistant", "re one"], ["user", "two"], ["assistant", SUMMARY], ["user", "yes"], ["assistant", "re yes"]]);
	put("s1", "user", "five", 63);
	const all = [...talk, "yes"].flatMap((t) => [`s1 ${t}`, `s1 re ${t}`]);
	expect(said()).toEqual([...all, "s1 five"]);
	expect(new Set(hermesMessages(file, 0).events.map((e) => e.uuid)).size).toBe(13);
	expect(said((START + 52) * 1000)).toEqual(["s1 yes", "s1 re yes", "s1 five"]);
});
test("a session that branched off begins after the copies, in the folder of the other one", () => {
	session("s1", "cli"); session("s2", "cli", "s1", null);
	put("s1", "user", "one", 0); put("s1", "assistant", "re one", 1);
	put("s2", "user", "one", 20); put("s2", "assistant", "re one", 20.001); put("s2", "user", "one", 25);
	expect(said()).toEqual(["s1 one", "s1 re one", "s2 one"]);
	expect(hermesMessages(file, 0).events.at(-1)).toMatchObject({ cwd: "/w/shop", project: "shop" });
});
test("a message that Hermes writes again keeps its id", () => {
	session("s1", "cli"); put("s1", "user", "one", 0); put("s1", "assistant", "re one", 1);
	const ids = () => hermesMessages(file, 0).events.map((e) => e.uuid), first = ids();
	change((db) => db.run("DELETE FROM messages"));
	put("s1", "user", "one", 9); put("s1", "assistant", "other", 9.1);
	expect(ids()[0]).toBe(first[0]);
	expect(ids()[1]).not.toBe(first[1]);
});
test("finds the database of each profile, and sends what is new", async () => {
	await mkdir(join(dir, "profiles", "work"), { recursive: true });
	await Bun.write(join(dir, "profiles", "work", "state.db"), await Bun.file(file).bytes());
	expect(hermesFiles(0).sort()).toEqual([join(dir, "profiles", "work", "state.db"), file]);
	expect(hermesFiles(Date.now() + 60_000)).toEqual([]);
	expect([isHermesFile(file), isHermesFile("/x/sessions.db")]).toEqual([true, false]);
	session("s1", "cli"); put("s1", "user", "one", 0);
	const state = {};
	await ingestHermes(config, file, state);
	expect(received).toMatchObject([{ text: "one" }]);
	put("s1", "user", "later", 3600);
	await ingestHermes(config, file, state);
	put("s1", "user", "much later", 7200); received = [];
	await ingestHermes(config, file, state);
	expect(received.map((e) => e.text)).toEqual(["later", "much later"]);
});
test("the tokens of each model count once, for the session that the person sees", async () => {
	session("s1", "cli"); session("a1", "subagent", "s1", null); session("t1", "telegram");
	for (const id of ["s1", "a1", "t1"]) put(id, "user", "hi", 0);
	const state: Parameters<typeof ingestHermes>[2] = {};
	await ingestHermes(config, file, state); // a version without counts
	expect(counts).toEqual([]);
	delete state[file]!.counted; // as extra-memory before 2.185.0 left it
	change((db) => db.run("CREATE TABLE session_model_usage (session_id TEXT, model TEXT, task TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, last_seen REAL)"));
	const use = (id: string, model: string, task: string, output: number, at: number) => change((db) => db.query("INSERT INTO session_model_usage VALUES (?, ?, ?, 40, ?, 60, 5, ?)").run(id, model, task, output, START + at));
	use("s1", "m", "", 7, 1); use("s1", "m", "title", 1, 2); use("s1", "n", "", 0, 1); use("a1", "", "", 3, 1); use("t1", "m", "", 9, 1);
	received = [];
	await ingestHermes(config, file, state);
	expect(received).toHaveLength(2); // once more: the API leaves out what it has
	expect(counts.sort((a, b) => a.uuid.localeCompare(b.uuid))).toEqual([
		{ uuid: "hermes:a1:", session_id: "s1", ts: "2026-12-01T10:00:01.000Z", model: null, input: 40, output: 3, cache_read: 60, cache_write: 5 },
		{ uuid: "hermes:s1:m", session_id: "s1", ts: "2026-12-01T10:00:02.000Z", model: "m", input: 80, output: 8, cache_read: 120, cache_write: 10 },
		{ uuid: "hermes:s1:n", session_id: "s1", ts: "2026-12-01T10:00:01.000Z", model: "n", input: 40, output: 0, cache_read: 60, cache_write: 5 }]);
	use("s1", "n", "more", 4, 3601);
	expect(hermesMessages(file, (START + 3600) * 1000).counts.map((c) => [c.uuid, c.output])).toEqual([["hermes:s1:n", 4]]);
});
