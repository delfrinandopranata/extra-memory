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
