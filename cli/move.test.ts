import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { move } from "./move";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const post = async (path: string, body: object) => (await fetch(`${config.url}${path}`, { method: "POST", body: JSON.stringify(body) })).json() as any;
const store = (session_id: string, n: number) => post("/x/ingest", { events: [{ uuid: `${session_id}-${n}`, session_id, project: "Code", cwd: "/Users/a/Code/x", ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind: "prompt", text: `prompt ${n}`, machine: "m" }] });
const projects = async (id: string) => [(await sql`SELECT project FROM xm.sessions WHERE session_id = ${id}`)[0].project, ...(await sql`SELECT project FROM xm.events WHERE session_id = ${id} ORDER BY ts`).map((r) => r.project)];

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-move-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await store("wrong-1", 5);
	await store("other-1", 5);
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("a session moves with what it did and what it still does, and no other one does", async () => {
	const moved = await move(config, "wrong", "shop");
	expect(moved.data).toEqual({ session_id: "wrong-1", project: "Code", to: "shop", events: 1, new_project: true });
	expect(moved.text).toEndWith("To move it back: extra-memory move wrong-1 Code");
	await store("wrong-1", 6);
	await store("wrong-1", 1); // an import can bring an earlier event later
	expect(await projects("wrong-1")).toEqual(["shop", "shop", "shop", "shop"]);
	expect(await projects("other-1")).toEqual(["Code", "Code"]);
});
test("naming the folders of projects sorts the other sessions, not a moved one", async () => {
	await move(config, "wrong", "Code");
	await post("/x/projects", { folders: ["Code"] });
	expect(await post("/x/projects/sort", {})).toMatchObject({ scanned: 4, events: 1, sessions: 1 });
	expect(await projects("other-1")).toEqual(["x", "x"]);
	expect(await projects("wrong-1")).toEqual(["Code", "Code", "Code", "Code"]);
	expect((await move(config, "wrong", "Code")).text).toContain("stays there");
});
test("says what is wrong, and changes nothing", async () => {
	await expect(move(config, "nothing-like-it", "shop")).rejects.toThrow("session not found");
	await expect(move(config, "wrong", "*")).rejects.toThrow("every project");
	await expect(move(config, "wrong", " ")).rejects.toThrow("required");
	expect((await move(config, "wrong", "it's here")).data.new_project).toBe(true);
	expect((await move(config, "wrong", "Code")).text).toEndWith(`move wrong-1 'it'\\''s here'`);
});
