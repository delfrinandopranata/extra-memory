import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm, removeExpired } from "../server/xm";
import { keep } from "./keep";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const run = (given?: string, options = {}) => keep(config, given, { dryRun: false, force: false, ...options });
const post = (path: string, body: object) => fetch(`${config.url}${path}`, { method: "POST", body: JSON.stringify(body) });
const left = async () => (await sql`SELECT session_id FROM xm.sessions ORDER BY 1`).map((r) => r.session_id);
const DAY = 86_400_000;

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-keep-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await post("/x/ingest", { events: ([["new", 1], ["month", 40], ["old", 500], ["pinned", 500], ["note:1", 500]] as const).map(([id, days]) => ({ ...(id === "note:1" ? { client: "note" } : {}), uuid: id, session_id: id, project: "p", ts: new Date(Date.now() - days * DAY).toISOString(), kind: "prompt", text: id, machine: "m" })) });
	await post("/x/pins", { id: "pinned" });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("nothing is deleted until a time is chosen, and only by who says so", async () => {
	expect((await run()).text).toContain("Everything is kept");
	expect(await removeExpired(sql)).toBeNull();
	for (const wrong of ["0d", "365", "12h", "999y", "always", ""]) await expect(run(wrong, { force: true })).rejects.toThrow("the time must be like");
	await expect(run("365d")).rejects.toThrow("--force");
	expect((await run("1y", { dryRun: true })).data).toMatchObject({ days: 365, sessions: 1, pinned: 1, notes: 1 });
	expect((await run()).data).toEqual({ days: null });
	for (const days of [0, 1.5, "7", undefined]) expect((await post("/x/keep", { days })).status).toBe(400);
	expect(await left()).toEqual(["month", "new", "note:1", "old", "pinned"]);
});
test("old sessions go at once and later ones when their time comes, but never a pinned one or a note", async () => {
	expect((await run("365d", { force: true })).text).toContain("Deleted now: 1 sessions (1 events). 1 older ones are pinned, and stay. 1 older ones are your own notes, and stay.");
	expect(await left()).toEqual(["month", "new", "note:1", "pinned"]);
	expect((await run()).data).toEqual({ days: 365 });
	expect(await removeExpired(sql, Date.now() + 330 * DAY)).toMatchObject({ sessions: 1 });
	expect(await left()).toEqual(["new", "note:1", "pinned"]);
	await run("forever");
	expect(await removeExpired(sql, Date.now() + 9000 * DAY)).toBeNull();
	expect(await left()).toEqual(["new", "note:1", "pinned"]);
});
