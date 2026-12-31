import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { XmEvent } from "./events";
import { ingestOpenhands, parseIngestArgs } from "./ingest";
import { isFirstPrompt, isOpenhandsDir, openhandsConversation, openhandsSessions } from "./openhands";

const ID = "168e5cb6-3346-46f3-86f2-979b2b4e51ef", SUB = "21fb4c320033483abf125b8fc6928fed", before = process.env.OPENHANDS_PERSISTENCE_DIR;
let home: string, dir: string, received: XmEvent[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	received.push(...((await req.json()) as { events: XmEvent[] }).events);
	return Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const text = (value: string) => [{ type: "text", text: value }];
const at = (n: number) => `2026-12-01T10:00:${String(n).padStart(2, "0")}.123456`;
const put = (folder: string, n: number, event: object | string) => Bun.write(join(folder, "events", `event-${String(n).padStart(5, "0")}-0000${n}.json`),
	typeof event === "string" ? event : JSON.stringify({ id: `${folder === dir ? "e" : "s"}${n}`, timestamp: at(n), ...event }));
const said = (source: string, value: string, more: object = {}) => ({ source, kind: "MessageEvent", llm_message: { role: source, content: text(value) }, ...more });
const call = (tool_name: string, args: object, thought: object[] = []) => ({ source: "agent", kind: "ActionEvent", thought, tool_name, tool_call: { arguments: JSON.stringify({ ...args, security_risk: "LOW", summary: "s" }) } });
const state = () => JSON.stringify({ workspace: { working_dir: "/w/shop", kind: "LocalWorkspace" } });

beforeAll(async () => {
	process.env.OPENHANDS_PERSISTENCE_DIR = home = await mkdtemp(join(tmpdir(), "xm-openhands-"));
	dir = openhandsConversation(ID);
	const sub = join(dir, "subagents", SUB);
	for (const folder of [dir, sub]) { await mkdir(join(folder, "events"), { recursive: true }); await Bun.write(join(folder, "base_state.json"), state()); }
	await put(dir, 0, { source: "hook", kind: "HookExecutionEvent", hook_event_type: "UserPromptSubmit" });
	await put(sub, 1, said("user", "look at the parser", { sender: "OpenHands Agent" }));
	await put(sub, 2, said("agent", "It is slow."));
});
afterAll(async () => {
	if (before === undefined) delete process.env.OPENHANDS_PERSISTENCE_DIR; else process.env.OPENHANDS_PERSISTENCE_DIR = before;
	server.stop(true);
	await rm(home, { recursive: true, force: true });
});

test("the first prompt of a conversation is told from later ones", async () => {
	expect(await isFirstPrompt("../../etc")).toBe(true);
	expect(await isFirstPrompt(ID)).toBe(true);
	await put(dir, 1, said("user", "fix the parser", { extended_content: text("from a hook") }));
	expect(await isFirstPrompt(ID)).toBe(false);
});

test("prompts, replies and tool calls are stored once, and a half-written event waits", async () => {
	await put(dir, 2, call("terminal", { command: "bun test" }, text("Looking.")));
	await put(dir, 3, { source: "environment", kind: "ObservationEvent", observation: { content: text("output") } });
	await put(dir, 4, call("file_editor", { command: "view", path: "/w/shop/a.ts" }));
	await put(dir, 5, call("file_editor", { command: "str_replace", path: "/w/shop/a.ts", old_str: "a", new_str: "b" }));
	await put(dir, 6, call("think", { thought: "hm" }));
	await put(dir, 7, "{ broken");
	await put(dir, 8, call("finish", { message: "It is fixed." }));
	await put(dir, 9, '{"id":"e9"');
	const kept = {}, id = ID;
	await ingestOpenhands(config, dir, kept);
	expect(received.map((e) => [e.kind, e.tool, e.text])).toEqual([["prompt", null, "fix the parser"], ["reply", null, "Looking."], ["tool", "terminal", '{"command":"bun test"}'],
		["tool", "view", '{"command":"view","path":"/w/shop/a.ts"}'], ["tool", "file_editor", '{"command":"str_replace","path":"/w/shop/a.ts","old_str":"a","new_str":"b"}'], ["reply", null, "It is fixed."]]);
	expect(received[0]).toMatchObject({ uuid: "openhands:e1", session_id: id, project: "shop", cwd: "/w/shop", client: "openhands", ts: new Date(at(1)).toISOString() });
	expect(new Set(received.map((e) => e.uuid)).size).toBe(received.length);
	received = [];
	await put(dir, 9, said("agent", "Anything else?"));
	await ingestOpenhands(config, dir, kept);
	expect(received.map((e) => e.text)).toEqual(["Anything else?"]);
	received = [];
	await ingestOpenhands(config, dir, kept);
	expect(received).toEqual([]);
});

test("a subagent's work belongs to the conversation that started it", async () => {
	received = [];
	await ingestOpenhands(config, join(dir, "subagents", SUB), {});
	expect(received.map((e) => [e.session_id, e.kind, e.tool, e.text])).toEqual([[ID, "tool", "subagent", "look at the parser"], [ID, "tool", "subagent", "It is slow."]]);
});

test("changed conversations are found, those of subagents included", async () => {
	const found = async (since: number) => { const all: string[] = []; for await (const d of openhandsSessions(since)) all.push(d); return all; };
	const sub = join(dir, "subagents", SUB);
	expect(await found(0)).toEqual([dir, sub]);
	await utimes(join(dir, "events"), 1000, 1000);
	expect(await found(2_000_000)).toEqual([sub]);
	expect(await found(Date.now() + 60_000)).toEqual([]);
	expect(parseIngestArgs(["--own", dir]).files).toEqual([dir]);
	expect(isOpenhandsDir(join(dir, "events"))).toBe(false);
	expect(await readdir(home)).toEqual(["conversations"]);
});
