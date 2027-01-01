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
const call = async (path: string) => { const reply = await fetch(`${config.url}${path}`); return { status: reply.status, body: (await reply.json()) as any }; };
const ids = async (query = "") => (await call(`/x/sessions?unfinished=true${query}`)).body.sessions.map((s: any) => s.session_id);
const started = Date.UTC(2026, 0, 1);
/** A session whose events are of these kinds, a second apart, from `at`. */
const session = (id: string, kinds: string[], at = started, more = {}) => kinds.map((kind, n) => ({ uuid: `${id}:${n}`, session_id: id, project: "p", ts: new Date(at + n * 1000).toISOString(), kind, tool: kind === "tool" ? "Bash" : null, text: `${kind} ${n}`, machine: "m", ...more }));

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-unfinished-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const same = new Date(started).toISOString();
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [
		...session("done-1", ["prompt", "tool", "reply"], started + 1e6), ...session("asked-1", ["prompt", "reply", "prompt"], started + 2e6),
		...session("tool-1", ["prompt", "reply", "tool"], started + 3e6), ...session("alone-1", ["prompt"], started + 4e6),
		...session("note-1", ["prompt"], started, { client: "note" }), ...session("now-1", ["prompt"], Date.now()),
		...session("same-1", ["prompt", "tool", "reply"]).map((e) => ({ ...e, ts: same })),
	] }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("lists the sessions whose last event is no reply, without notes and without work that may still go on", async () => {
	expect(await ids()).toEqual(["alone-1", "tool-1", "asked-1"]);
	expect(await ids("&limit=1&offset=1")).toEqual(["tool-1"]);
	expect(await ids("&query=nothing")).toEqual([]);
	expect((await call("/x/sessions?unfinished=true")).body.unfinished).toBe(true);
	expect((await call("/x/sessions?unfinished=false")).body.sessions).toHaveLength(7);
	expect((await call("/x/sessions?unfinished=yes")).status).toBe(400);
});
test("a name is no work, and a reply that comes later ends it", async () => {
	await name(config, "done", ["Done"], false);
	await name(config, "same", ["Same"], false);
	expect(await ids()).toEqual(["alone-1", "tool-1", "asked-1"]);
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: session("alone-1", ["prompt", "reply"], started + 4e6) }) });
	expect(await ids()).toEqual(["tool-1", "asked-1"]);
});
