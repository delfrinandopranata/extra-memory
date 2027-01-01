import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { name } from "./name";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const get = async (path: string) => (await fetch(`${config.url}${path}`)).json() as any;
const post = async (path: string, body: object) => (await fetch(`${config.url}${path}`, { method: "POST", body: JSON.stringify(body) })).json() as any;
const event = (session_id: string, n: number, more = {}) => ({ uuid: `${session_id}-${n}`, session_id, project: "p", ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind: "prompt", text: `continue ${n}`, machine: "m", ...more });
const listed = async () => (await get("/x/sessions")).sessions.map((s: any) => [s.session_id, s.first_prompt, s.events]);
const named = (id: string, words: string) => name(config, id, words.split(" "), false);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-name-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await post("/x/ingest", { events: [event("aaaa-1", 1), event("bbbb-1", 2), event("note-1", 0, { client: "note" })] });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("the name stands in every list, also after more work and a second name", async () => {
	await named("aaaa", "Payment  retry");
	expect((await named("aaaa", "Payment retries")).data).toEqual({ session_id: "aaaa-1", project: "p", name: "Payment retries", before: "Payment retry" });
	await post("/x/ingest", { events: [event("aaaa-1", 3), event("aaaa-1", 0)] });
	expect(await listed()).toEqual([["aaaa-1", "Payment retries", 4], ["bbbb-1", "continue 2", 1], ["note-1", "continue 0", 1]]);
	expect((await sql`SELECT count(*)::int AS n FROM xm.events WHERE session_id = 'aaaa-1'`)[0].n).toBe(4);
	expect((await get("/x/session?id=aaaa-1")).session.first_prompt).toBe("Payment retries");
	expect((await get("/x/context?project=p")).sessions[0].first_prompt).toBe("Payment retries");
	expect((await get("/x/recap?since=2026-01-01")).entries.map((e: any) => e.first_prompt)).toContain("Payment retries");
	expect((await post("/x/search", { query: "retries" })).results.map((r: any) => r.session_id)).toEqual(["aaaa-1"]);
});
test("words find a session by its name and by its first prompt", async () => {
	const ids = async (query: string) => (await get(`/x/sessions?query=${encodeURIComponent(query)}`)).sessions.map((s: any) => s.session_id);
	expect(await Promise.all(["RETRIES pay", "payment continue", "continue", "payment 100%", "_"].map(ids))).toEqual([["aaaa-1"], ["aaaa-1"], ["aaaa-1", "bbbb-1", "note-1"], [], []]);
	expect((await get("/x/sessions?query=2")).query).toBe("2");
});
test("the name comes back from an export, in any order, and goes with a redacted text", async () => {
	const { rows } = await get("/x/export?part=events");
	await sql`TRUNCATE xm.tokens, xm.events, xm.sessions`;
	for (const row of rows.toReversed()) await post("/x/ingest", { events: [row] });
	expect((await listed())[0]).toEqual(["aaaa-1", "Payment retries", 4]);
	await post("/x/redact", { text: "Payment", dry_run: false });
	expect((await listed())[0][1]).toBe("[removed] retries");
});
test("takes a name off, and refuses what cannot have one", async () => {
	expect((await name(config, "aaaa", [], true)).text).toStartWith("Took the name off");
	expect((await name(config, "aaaa", [], true)).text).toEndWith("has no name.");
	expect((await listed())[0]).toEqual(["aaaa-1", "continue 0", 3]);
	await expect(name(config, "aaaa", [], false)).rejects.toThrow("say the name");
	await expect(name(config, "aaaa", ["x"], true)).rejects.toThrow("not both");
	await expect(named("aaaa", "x".repeat(201))).rejects.toThrow("at most 200");
	await expect(named("note-1", "x")).rejects.toThrow("this is a note");
	await expect(named("cccc", "x")).rejects.toThrow("session not found");
});
