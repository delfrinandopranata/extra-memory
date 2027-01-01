import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { periodsBetween, when } from "./when";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const get = async (query: string) => (await fetch(`${config.url}/x/when?${query}`)).json() as any;

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-when-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const rows: [string, string, string, string, object?][] = [["a", "shop", "2026-01-31T20:00", "try redis"], ["a", "shop", "2026-01-31T20:01", "redis runs", { kind: "reply" }], ["b", "blog", "2026-04-02T10:00", "redis again"], ["c", "shop", "2026-06-10T10:00", "drop redis"], ["d", "shop", "2026-06-11T10:00", "drop redis now"],
		["e", "shop", "2026-06-01T10:00", "数据库连接"], ["f", "shop", "2026-06-03T10:00", "看数据库"]];
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: rows.map(([session_id, project, ts, text, more], n) => ({ uuid: `u-${n}`, session_id, project, ts: `${ts}:00Z`, kind: "prompt", text, machine: "m", ...more })) }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("counts the matches per month, week or day, by the time between the first and the last", async () => {
	expect(await get("query=redis")).toMatchObject({ project: null, unit: "month", matches: 5, sessions: 4, first: { session_id: "a", project: "shop" }, last: { session_id: "d" },
		periods: [{ start: "2026-01-01", matches: 2, sessions: 1 }, { start: "2026-04-01", sessions: 1 }, { start: "2026-06-01", matches: 2, sessions: 2 }], projects: [{ project: "shop", sessions: 3 }, { project: "blog", sessions: 1 }] });
	expect((await get("query=redis&timezone=Asia/Jakarta&until=2026-03-01")).periods).toEqual([{ start: "2026-02-01", matches: 2, sessions: 1 }]);
	expect(await get("query=redis&since=2026-04-01")).toMatchObject({ unit: "week", periods: [{ start: "2026-03-30" }, { start: "2026-06-08", sessions: 2 }] });
	expect(await get("query=redis -now&project=shop&kind=prompt&since=2026-06-01")).toMatchObject({ unit: "day", project: "shop", periods: [{ start: "2026-06-10", sessions: 1 }] });
	expect(await get("query=数据库")).toMatchObject({ matches: 2, unit: "day" });
	// Both words, either word, a word with others around it, and without a word. A rough first check must not leave one of them out.
	for (const [query, sessions] of [["数据库 连接", 1], ["数据库 看", 1], ["连接 OR 看", 2], ["看 OR redis", 5], ["数据库 -连接", 1], ["-连接 redis", 4]] as const) expect([query, (await get(`query=${encodeURIComponent(query)}`)).sessions]).toEqual([query, sessions]);
	expect(await get("query=nothing")).toMatchObject({ matches: 0, periods: [], projects: [], first: null });
	expect((await get("query=")).error).toContain("query");
});
test("periods without matches are in between", () => {
	expect(periodsBetween("2026-11-01", "2027-02-01", "month")).toEqual(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
	expect(periodsBetween("2026-12-28", "2027-01-04", "week")).toEqual(["2026-12-28", "2027-01-04"]);
	expect(periodsBetween("2026-12-31", "2026-12-31", "day")).toEqual(["2026-12-31"]);
});
test("draws a bar for each period", async () => {
	const { text } = await when(config, "redis", {});
	expect(text).toStartWith(`5 matches in 4 sessions, per month\n\n2026-0`);
	expect(text).toContain(`\n2026-05\n2026-06  ${"#".repeat(30)} 2 sessions\n\nFirst  2026-01-31 20:00  shop  session a\nLast   2026-06-11 10:00  shop  session d\n\nProjects\n  shop: 3 sessions\n  blog: 1 session`);
	expect((await when(config, "none", { project: "shop" })).text).toBe(`"none" did not come up in project shop. Look in every project with --project '*'.`);
});
