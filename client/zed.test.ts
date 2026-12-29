import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { XmEvent } from "./events";
import { ingestZed } from "./ingest";
import { QUIET_MS, zedEvents, zedRows, type ZedRow } from "./zed";

const created = "2026-12-01T10:00:00.123456789+00:00", updated = "2026-12-01T10:05:00.000000001+00:00";
const user = (id: string, text: string) => ({ User: { id, content: [{ Mention: { uri: "file:///x", content: "file text" } }, { Text: text }] } });
const messages = [
	user("p1", "read the nougat file"),
	{ Agent: { content: [{ Thinking: { text: "hmm" } }, { Text: "Let me look." }, { ToolUse: { id: "t", name: "read_file", raw_input: '{"path":"a"}', input: { type: "json", value: { path: "a" } } } }],
		tool_results: { t: { content: "secret file text" } } } },
	"Resume",
	{ Agent: { content: [{ Text: "It says hello." }] } },
	user("p2", "and now?"),
	{ Agent: { content: [{ Text: "Half an ans" }] } },
];
const row = (over: Partial<ZedRow> = {}): ZedRow => ({ id: "thread-1", updated_at: updated, created_at: created, folder_paths: "/home/me/proj/a\n/home/me/work/b", folder_paths_order: "1,0",
	data_type: "zstd", data: Bun.zstdCompressSync(JSON.stringify({ messages })), ...over });

test("a thread becomes prompts, replies and tool calls, without thinking, files or results", () => {
	const events = zedEvents(row(), true);
	expect(events.map((e) => [e.uuid, e.kind, e.tool, e.text])).toEqual([
		["zed:p1:0", "prompt", null, "read the nougat file"], ["zed:p1:1", "reply", null, "Let me look."], ["zed:p1:2", "tool", "read_file", '{"path":"a"}'],
		["zed:p1:3", "reply", null, "It says hello."], ["zed:p2:0", "prompt", null, "and now?"], ["zed:p2:1", "reply", null, "Half an ans"]]);
	expect(events[0]).toMatchObject({ session_id: "thread-1", client: "zed", cwd: "/home/me/work/b", project: "work", ts: "2026-12-01T10:00:00.123Z" });
	expect(events.map((e) => e.ts)).toEqual(events.map((e) => e.ts).toSorted());
	expect(events.at(-1)?.ts).toBe("2026-12-01T10:05:00.000Z");
});

test("the last turn is left out while it can still change", () => {
	expect(zedEvents(row(), false).map((e) => e.uuid)).toEqual(["zed:p1:0", "zed:p1:1", "zed:p1:2", "zed:p1:3"]);
});

test("a subagent's thread belongs to the session that started it", () => {
	expect(zedEvents(row({ parent_id: "parent", data_type: "json", data: new TextEncoder().encode(JSON.stringify({ messages: messages.slice(0, 1) })) }), true))
		.toMatchObject([{ session_id: "parent", kind: "tool", tool: "subagent" }]);
});

let dir: string, file: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-zed-"));
	file = join(dir, "threads.db");
	const db = new Database(file, { create: true });
	db.run("CREATE TABLE threads (id TEXT PRIMARY KEY, summary TEXT, updated_at TEXT, data_type TEXT, data BLOB, parent_id TEXT, folder_paths TEXT, folder_paths_order TEXT, created_at TEXT)");
	for (const r of [row({ id: "broken", data: new Uint8Array([1, 2, 3]) }), row()]) {
		db.query("INSERT INTO threads VALUES (?, '', ?, ?, ?, NULL, ?, ?, ?)").run(r.id, r.updated_at, r.data_type, r.data, r.folder_paths!, r.folder_paths_order!, r.created_at!);
	}
	db.close();
});
beforeEach(() => { received = []; });
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true, force: true }); });

test("a thread is sent up to its last finished turn, then whole, then not again; a damaged one stops nothing", async () => {
	const state = {}, changed = Date.parse(updated);
	await ingestZed(config, state, 0, file, changed + 1000);
	expect(received).toHaveLength(4);
	received = [];
	await ingestZed(config, state, 0, file, changed + QUIET_MS);
	expect(received).toHaveLength(6);
	received = [];
	await ingestZed(config, state, 0, file, changed + 2 * QUIET_MS);
	expect(received).toHaveLength(0);
});

test("only threads that changed since then are read, and a machine without Zed has none", () => {
	expect([...zedRows(Date.parse(updated) + 1, file)]).toHaveLength(0);
	expect([...zedRows(0, join(dir, "missing.db"))]).toHaveLength(0);
});
