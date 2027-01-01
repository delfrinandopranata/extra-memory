import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { editNote, note, notes } from "./note";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-notes-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [{ uuid: "s-1", session_id: "session-1", project: "shop", ts: new Date().toISOString(), kind: "prompt", text: "the port", machine: "m", client: "codex" }] }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("lists only notes, the newest first, and changes one in place", async () => {
	const first = (await note(config, ["port 8082 is taken"], "shop", true)).data.session_id;
	await Bun.sleep(5);
	const second = (await note(config, ["line 1\nline 2"], "web")).data.session_id;
	const all = await notes(config, [], {}, 20);
	expect(all.data.notes.map((n) => n.session_id)).toEqual([second, first]);
	expect(all.text).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d  web  note:\S+\n  line 1\n  line 2\n/);
	expect((await editNote(config, first.slice(0, 14), ["-"], async () => "the gate is free\n")).text).toBe(`Changed the note ${first}. Its old text is gone.`);
	expect((await notes(config, ["gate"], { project: "shop" }, 20)).data.notes.map((n) => [n.session_id, n.text])).toEqual([[first, "the gate is free"]]);
	expect((await notes(config, ["port"], { project: "shop" }, 20)).text).toBe(`No note with "port" in project shop. Look in every project with --project '*'.`);
	expect((await sql`SELECT first_prompt, events FROM xm.sessions WHERE session_id = ${first}`)[0]).toEqual({ first_prompt: "the gate is free", events: 1 });
	const { pinned } = await (await fetch(`${config.url}/x/pins`)).json() as any;
	expect(pinned.map((p: any) => p.first_prompt)).toEqual(["the gate is free"]);
});
test("changes nothing but a note", async () => {
	await expect(editNote(config, "session-1", ["x"])).rejects.toThrow("this is not a note");
	await expect(editNote(config, "note:none", ["x"])).rejects.toThrow("session not found");
	await expect(editNote(config, "note:none", [" "])).rejects.toThrow("the note is empty");
	expect((await sql`SELECT text FROM xm.events WHERE uuid = 's-1'`)[0].text).toBe("the port");
});

test("a note gets tags at once, and its tags and name are no notes", async () => {
	const { data, text } = await note(config, ["monthly invoices"], "bills", false, undefined, undefined, undefined, ["#Acme", "billing"]);
	expect(data).toMatchObject({ tags: ["acme", "billing"] });
	expect(text).toStartWith("Stored with #acme #billing. ");
	await fetch(`${config.url}/x/session/name`, { method: "POST", body: JSON.stringify({ id: data.session_id, name: "acme wishes" }) });
	await note(config, ["no tag"], "bills");
	expect((await notes(config, [], { project: "bills" }, 20)).data.notes.map((n) => n.text)).toEqual(["no tag", "monthly invoices"]);
	expect((await notes(config, [], { tag: "acme" }, 20)).data.notes.map((n) => n.session_id)).toEqual([data.session_id]);
	expect((await notes(config, ["invoices"], { tag: "acme" }, 20)).data.notes).toHaveLength(1);
	expect((await notes(config, ["acme"], { project: "bills" }, 20)).data.notes).toEqual([]);
	expect((await notes(config, [], { project: "bills", tag: "none" }, 20)).text).toContain("in project bills with the tag #none.");
	await expect(note(config, ["x"], "bills", false, undefined, undefined, undefined, ["a+b"])).rejects.toThrow("The note is stored, but without the tag");
});

test("lists the notes of a time, and prints them in full as Markdown", async () => {
	const long = `# Plan\n\n${"word ".repeat(200)}end`, at = (id: string, ts: string, text: string, machine = "mac") => ({ uuid: `note:${id}:0`, session_id: `note:${id}`, project: "times", ts, kind: "prompt", text, machine, client: "note" });
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [at("dec", "2025-12-10T10:00:00Z", long), at("jan", "2026-01-10T10:00:00Z", "new word", "box")] }) });
	const ids = async (filter: Record<string, string>, words: string[] = []) => (await notes(config, words, { project: "times", ...filter }, 20)).data.notes.map((n) => n.session_id);
	expect(await ids({})).toEqual(["note:jan", "note:dec"]);
	expect(await ids({ until: "2026-01-01" })).toEqual(["note:dec"]);
	expect(await ids({ since: "2026-01-01" }, ["word"])).toEqual(["note:jan"]);
	expect(await ids({ machine: "box" })).toEqual(["note:jan"]);
	expect((await notes(config, [], { project: "times", until: "2020-01-01" }, 20)).text).toStartWith("No note of that time in project times");
	const { text } = await notes(config, [], { project: "times" }, 20);
	expect(text).toContain("…\n  All of it: extra-memory show note:dec:0 --limit 1");
	expect(text.match(/All of it/g)).toHaveLength(1);
	const whole = `## 2025-12-10 10:00\n\n${long}`;
	expect((await notes(config, [], { project: "times" }, 20, true)).text).toBe(`## 2026-01-10 10:00\n\nnew word\n\n${whole}`);
	expect((await notes(config, ["plan"], { project: "times" }, 20, true)).text).toBe(whole);
	expect((await notes(config, ["plan"], {}, 20, true)).text).toStartWith("## 2025-12-10 10:00, times\n");
	const old = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ project: null, events: [] }) }), older = { url: `http://127.0.0.1:${old.port}`, token: "t" };
	try { for (const [filter, markdown] of [[{ until: "1d" }, false], [{}, true]] as const) await expect(notes(older, [], filter, 20, markdown)).rejects.toThrow(); } finally { await old.stop(true); }
});
