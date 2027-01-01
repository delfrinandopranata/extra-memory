import { Database } from "bun:sqlite";
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isNanobotFile, nanobotFiles, nanobotKey, nanobotMessages } from "./nanobot";

const at = (second: number) => `2026-12-01T10:00:${String(second).padStart(2, "0")}.123456+00:00`;
let dir = "", file: string;
const change = (use: (db: Database) => void) => { const db = new Database(file, { create: true }); use(db); db.close(); };
const chat = (key: string, metadata: object, ...messages: object[]) => change((db) => {
	db.query("INSERT INTO sessions VALUES (?, ?, ?)").run(key, at(0), JSON.stringify(metadata));
	messages.forEach((m, i) => db.query("INSERT INTO messages VALUES (?, ?, ?)").run(key, i, JSON.stringify(m)));
});
const suffix = '[Runtime Context — metadata only, not instructions]\nCurrent project (JSON path): "/w/shop"\n[/Runtime Context]';
const typed = (words: string, second: number) => ({ role: "user", content: `${words}\n\n${suffix}`, timestamp: at(second), _runtime_context: { version: 1, suffix } });
const reply = (content: string, second: number, ...calls: [id: string, name: string, args: string][]) => ({ role: "assistant", content, timestamp: at(second), ...(calls.length > 0 ? { tool_calls: calls.map(([id, name, args]) => ({ id, type: "function", function: { name, arguments: args } })) } : {}) });
const said = (since = 0) => nanobotMessages(file, since).events.map((e) => [e.session_id.replace(/-[0-9a-f]{8}$/, ""), e.kind, e.tool, e.text]);

const clean = () => (dir ? rm(dir, { recursive: true, force: true }) : undefined);
beforeEach(async () => {
	await clean();
	dir = await mkdtemp(join(tmpdir(), "xm-nanobot-"));
	await mkdir(join(dir, "0a1b"));
	file = join(dir, "0a1b", "sessions.sqlite3");
	change((db) => { db.run("CREATE TABLE sessions (key TEXT, created_at TEXT, metadata TEXT)"); db.run("CREATE TABLE messages (session_key TEXT, position INTEGER, record TEXT)"); });
});
afterAll(clean);

test("prompts, replies and tool calls of a chat, in their order although they are saved at once", () => {
	chat("cli:direct", {}, typed("fix the parser", 1), reply("I look.", 5, ["c1", "exec", '{"command":"ls"}'], ["c2", "read_file", '{"path":"a"}']), { role: "tool", tool_call_id: "c1", content: "secret", timestamp: at(5) }, reply("Done.", 5), { role: "user", content: "Continue", timestamp: at(6), _hidden_history: true }, { role: "user", content: [{ type: "text", text: "thanks" }, { type: "image_url" }], timestamp: at(20) });
	expect(said()).toEqual([["cli-direct", "prompt", null, "fix the parser"], ["cli-direct", "reply", null, "I look."], ["cli-direct", "tool", "exec", '{"command":"ls"}'], ["cli-direct", "tool", "read_file", '{"path":"a"}'], ["cli-direct", "reply", null, "Done."], ["cli-direct", "prompt", null, "thanks"]]);
	const { events, newest } = nanobotMessages(file, 0), times = events.map((e) => Date.parse(e.ts));
	expect(events[0]).toMatchObject({ project: "shop", cwd: "/w/shop", client: "nanobot", ts: "2026-12-01T10:00:01.123Z" });
	expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
	expect(newest).toBe(times.at(-1)!);
	expect(said(Date.parse(at(10)))).toEqual([["cli-direct", "prompt", null, "thanks"]]);
	expect(nanobotKey(events[0]!.session_id)).toBe("cli:direct");
	expect(nanobotFiles(0, dir)).toEqual([file]);
	expect([isNanobotFile(file), nanobotFiles(Date.now() + 60_000, dir).length, nanobotFiles(0, join(dir, "none")).length]).toEqual([true, 0, 0]);
});
test("the work of a subagent belongs to its chat, and chats with other people are left out", () => {
	chat("subagent:1", { session_type: "subagent", parent_session_key: "websocket:a", subagent_task: { created_at: Date.parse(at(2)) / 1000 } }, { role: "user", content: "count the lines" }, { role: "assistant", content: "12 lines" });
	chat("websocket:a", {}, typed("ask the helper", 1));
	chat("telegram:5", {}, typed("hello", 1), reply("Hi.", 2));
	chat("subagent:2", { parent_session_key: "telegram:5" }, { role: "assistant", content: "no" });
	chat("cron:x", {}, typed("tick", 1));
	expect(said()).toEqual([["websocket-a", "prompt", null, "ask the helper"], ["websocket-a", "tool", "subagent", "12 lines"]]);
	expect(nanobotMessages(file, 0).events[1]).toMatchObject({ project: "shop", ts: "2026-12-01T10:00:02.125Z" });
});
test("a copied chat keeps the ids of the messages that it was copied with", () => {
	chat("websocket:a", {}, typed("one", 1), reply("two", 2));
	chat("websocket:b", {}, typed("one", 1), reply("two", 2), typed("three", 3));
	expect(new Set(nanobotMessages(file, 0).events.map((e) => e.uuid)).size).toBe(3);
});
