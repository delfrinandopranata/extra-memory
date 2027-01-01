import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { aroundOf, withAround } from "./around";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const url = `http://127.0.0.1:${server.port}`;

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-around-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const events = Array.from({ length: 8 }, (_, n) => ({ uuid: `e:${n}`, session_id: "s", project: "p", ts: `2026-01-01T10:0${n}:00Z`, kind: n % 2 ? "reply" : "prompt", text: `text ${n}`, machine: "m" }));
	await fetch(`${url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [...events, { ...events[0], uuid: "other", session_id: "t" }] }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("adds what came before and after each result in its session, also at the start and the end", async () => {
	const found = await withAround({ url, token: "t" }, ["e:0", "e:3", "e:7", "other", "e:1", "e:6"].map((uuid) => ({ uuid })), 2, 5_000);
	const ids = (events: { uuid: string }[]) => events.map((e) => e.uuid.slice(2)).join("");
	expect(found.map((f) => [f.uuid, ids(f.before), ids(f.after)])).toEqual([["e:0", "", "12"], ["e:3", "12", "45"], ["e:7", "56", ""], ["other", "", ""], ["e:1", "0", "23"], ["e:6", "45", "7"]]);
	expect(found[1].before[0]).toMatchObject({ kind: "reply", text: "text 1" });
});
test("takes 1 to 10", () => {
	expect([aroundOf("1"), aroundOf("10")]).toEqual([1, 10]);
	for (const wrong of ["0", "11", "-1", "x", ""]) expect(() => aroundOf(wrong)).toThrow("--around must be");
});
test("the command shows the lines around a result", async () => {
	const run = Bun.spawn(["bun", join(import.meta.dir, "main.ts"), "search", "--exact", "text 3", "-p", "p", "--around", "1"], { env: { ...process.env, XM_URL: url, XM_TOKEN: "t" }, stdout: "pipe", stderr: "pipe" });
	expect(await new Response(run.stdout).text()).toBe("2026-01-01 10:03  m  p  reply\n  | prompt  text 2\n  text 3\n  | prompt  text 4\n  session s\n  event e:3\n");
});
