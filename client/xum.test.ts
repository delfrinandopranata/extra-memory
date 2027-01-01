import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { XmEvent } from "./events";
import { ingestXum } from "./ingest";
import { isXumFile, xumChanged, xumDir, xumEvents, xumFiles, xumProject } from "./xum";

const time = Date.parse("2026-12-01T10:00:00Z");
const chat = (...messages: object[]) => messages.map((m) => `${JSON.stringify(m)}\n`).join("");
const text = (value: string) => ({ type: "text", text: value });
const message = (id: string, role: string, at: number, parts: object[], metadata = {}) => ({ id, role, parts, metadata: { timestamp: time + at, ...metadata } });
let dir: string;
const at = (session: string, name = "chat.jsonl") => join(dir, "sessions", session, name);
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-xum-"));
	await Bun.write(join(dir, "config.json"), JSON.stringify({ projects: [["/home/me/shop", { workspaces: [
		{ id: "aa", path: "/home/me/.xum/src/shop/fix" }, { id: "bb", path: "/home/me/.xum/src/shop/agent", parentWorkspaceId: "aa" }, { id: "cc", path: "/x", parentWorkspaceId: "bb" }] }], ["_scratch", { workspaces: [{ id: "dd", path: "/home/me/.xum/scratch/dd" }] }]] }));
	await Bun.write(at("aa"), chat(
		message("u1", "user", 0, [text("fix it")]),
		message("a1", "assistant", 1000, [{ type: "reasoning", text: "hm" }, { type: "dynamic-tool", toolName: "bash", input: { script: "make", timeout_secs: 5 }, timestamp: time + 2000, output: "secret" },
			{ type: "dynamic-tool", toolName: "file_edit_insert", input: { path: "a.ts", content: "x" } }, { ...text("Done."), timestamp: time + 3000 }]),
		message("u2", "user", 4000, [text("a monitor woke you")], { synthetic: true }),
		message("u3", "user", 5000, [text("shorten this chat")], { muxMetadata: { type: "compaction-request" } }),
		message("a3", "assistant", 6000, [text("summary")], { compactionBoundary: true })) + '{"id":"half');
});
afterAll(() => rm(dir, { recursive: true }));

test("a chat becomes prompts, replies and tool calls, in the project that Xum copied", async () => {
	const { events, newest } = await xumEvents(at("aa"));
	expect(events.map((e) => [e.uuid, e.ts.slice(17, 19), e.kind, e.tool, e.text])).toEqual([
		["xum:u1:0", "00", "prompt", null, "fix it"], ["xum:a1:1", "02", "tool", "bash", '{"command":"make","timeout_secs":5}'],
		["xum:a1:2", "01", "tool", "file_edit_insert", '{"path":"a.ts","content":"x"}'], ["xum:a1:3", "03", "reply", null, "Done."]]);
	expect(events[0]).toMatchObject({ session_id: "aa", client: "xum", cwd: "/home/me/shop", project: "shop" });
	expect(newest).toBe(time + 6000);
	expect(["/home/me/.xum/src/shop/fix/src", "/home/me/.xum/src/shop/fixed", "/home/me/.xum/scratch/dd"].map((cwd) => xumProject(cwd, dir))).toEqual(["/home/me/shop", null, null]);
});
test("a subagent's text is tool output, in the chat that started it", async () => {
	for (const id of ["bb", "cc"]) await Bun.write(at(id), chat(message(`${id}1`, "user", 0, [text("look")]), message(`${id}2`, "assistant", 1, [{ type: "dynamic-tool", toolName: "file_read", input: {} }])));
	for (const id of ["bb", "cc"]) expect((await xumEvents(at(id))).events).toMatchObject([{ session_id: "aa", kind: "tool", tool: "subagent", text: "look" }, { session_id: "aa", tool: "file_read" }]);
	await Bun.write(at("dd"), chat(message("d1", "user", 0, [text("hello")])));
	expect((await xumEvents(at("dd"))).events).toMatchObject([{ session_id: "dd", cwd: null, project: "unknown", kind: "prompt" }]);
});
test("only what is new is sent, also after Xum moved old messages away", async () => {
	const sent: XmEvent[] = [];
	const server = Bun.serve({ port: 0, fetch: async (req) => { const { events } = await req.json() as { events: XmEvent[] }; sent.push(...events); return Response.json({ inserted: events.length }); } });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" }, state = {}, file = at("ee"), hour = 3_600_000;
	const ids = () => sent.splice(0).map((e) => e.uuid);
	try {
		await Bun.write(file, chat(message("e1", "user", 0, [text("one")]), message("e2", "user", hour, [text("two")]), message("e3", "assistant", hour + 1, [])));
		await ingestXum(config, file, state);
		expect(ids()).toEqual(["xum:e1:0", "xum:e2:0"]);
		await ingestXum(config, file, state);
		expect(ids()).toEqual([]);
		// The answer took two hours, and replaces the empty line.
		await Bun.write(at("ee", "chat-archive.jsonl"), chat(message("e1", "user", 0, [text("one")])));
		await Bun.write(file, chat(message("e2", "user", hour, [text("two")]), message("e3", "assistant", hour + 1, [text("Done.")])));
		await utimes(file, new Date(), new Date(Date.now() + 5000));
		await ingestXum(config, file, state);
		expect(ids()).toEqual(["xum:e2:0", "xum:e3:0"]);
		await appendFile(at("ee", "chat-archive.jsonl"), "");
		await ingestXum(config, at("ee"), {});
		expect(ids()).toEqual(["xum:e1:0", "xum:e2:0", "xum:e3:0"]); // a first look reads both files
	} finally { server.stop(true); }
});
test("the folder of Mux is used where there is none of Xum", async () => {
	const { XUM_ROOT, MUX_ROOT } = process.env, home = join(dir, "home");
	delete process.env.XUM_ROOT; delete process.env.MUX_ROOT;
	try {
		expect(xumDir(home)).toBe(join(home, ".xum"));
		await mkdir(join(home, ".mux"), { recursive: true });
		expect(xumDir(home)).toBe(join(home, ".mux"));
		await mkdir(join(home, ".xum"));
		expect(xumDir(home)).toBe(join(home, ".xum"));
		process.env.MUX_ROOT = "/elsewhere";
		expect(xumDir(home)).toBe("/elsewhere");
	} finally {
		delete process.env.MUX_ROOT;
		if (XUM_ROOT) process.env.XUM_ROOT = XUM_ROOT;
		if (MUX_ROOT) process.env.MUX_ROOT = MUX_ROOT;
	}
	expect(xumChanged(join(dir, "none"))).toBeNull();
	expect(xumFiles(Date.now() + 60_000, dir)).toEqual([]);
	expect(xumFiles(0, dir).every(isXumFile)).toBe(true);
});
