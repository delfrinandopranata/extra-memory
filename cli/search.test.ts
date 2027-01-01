import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { COMMANDS } from "./main";

let dir: string, sql: Db, old = false;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
	const answer = await handleXm(sql, request, new URL(request.url).pathname);
	if (!old) return answer;
	const { per: _, ...rest } = await answer.json() as Record<string, unknown>;
	return Response.json(rest);
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const search = (words: string, flags = {}) => COMMANDS.search!.run(config, [words], { project: "*", per: "session", ...flags }) as Promise<{ data: { results: { session_id: string; uuid: string; text: string; matches: number }[] }; text: string }>;
const found = async (words: string, flags = {}) => (await search(words, flags)).data.results.map((h) => [h.uuid, h.matches]);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-search-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const rows = [["a", "redis f(x)"], ["a", "redis 数据库 again f(x)"], ["b", "redis redis redis"], ["c", "other"], ["a", "redis, the last 数据库"], ["b", "数据库"]];
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: rows.map(([session_id, text], n) => ({ uuid: `u${n}`, session_id, project: "p", ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind: "prompt", text, machine: "m" })) }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("shows each session once, with the first match in the order that was asked for", async () => {
	expect(await found("redis")).toEqual([["u4", 3], ["u2", 1]]);
	expect(await found("redis", { oldest: true })).toEqual([["u0", 3], ["u2", 1]]);
	expect((await found("redis", { relevance: true }))[0]).toEqual(["u2", 1]);
	expect(await found("redis", { limit: "1" })).toEqual([["u4", 3]]);
	expect(await found("f(x)", { exact: true })).toEqual([["u1", 2]]);
	expect(await found("f(x)", { exact: true, oldest: true })).toEqual([["u0", 2]]);
	expect(await found("数据库")).toEqual([["u5", 1], ["u4", 2]]);
	expect(await found("nothing")).toEqual([]);
});
test("says how many matches a session has, and shows the text", async () => {
	expect((await search("redis")).text).toBe("2026-01-01 00:04  m  p  prompt\n  redis, the last 数据库\n  session a, 3 matches\n  event u4\n2026-01-01 00:02  m  p  prompt\n  redis redis redis\n  session b, 1 match\n  event u2");
	expect((await search("redis", { per: undefined })).data.results.map((h) => h.uuid)).toEqual(["u4", "u2", "u1", "u0"]);
});
test("refuses another period, and a memory that is too old", async () => {
	await expect(search("redis", { per: "week" })).rejects.toThrow('--per must be session, not "week"');
	old = true;
	await expect(search("redis")).rejects.toThrow();
	old = false;
});
