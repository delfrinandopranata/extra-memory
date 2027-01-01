import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { hours, length, periodOf } from "./hours";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const get = async (query: string) => (await fetch(`${config.url}/x/hours?since=2026-01-01&${query}`)).json() as any;

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-hours-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	// shop: 10:00 to 10:20, a pause, 11:00 to 11:10, with two sessions at once. blog: 10:10 to 10:30.
	const rows: [string, string, string, object?][] = [["a", "shop", "05T10:00"], ["a", "shop", "05T10:10", { kind: "reply" }], ["b", "shop", "05T10:05"], ["b", "shop", "05T10:20", { kind: "reply" }], ["a", "shop", "05T11:00"], ["a", "shop", "05T11:10", { kind: "reply" }],
		["c", 'blog, "new"', "05T10:10"], ["c", 'blog, "new"', "05T10:25", { kind: "tool", tool: "Bash" }], ["c", 'blog, "new"', "05T10:30", { kind: "reply", client: "codex" }],
		["d", "shop", "06T23:55"], ["d", "shop", "07T00:05", { kind: "reply" }], ["n", "shop", "05T10:30", { client: "note" }]];
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: rows.map(([session_id, project, at, more], n) => ({ uuid: `u-${n}`, session_id, project, ts: `2026-01-${at}:00Z`, kind: "prompt", text: `text ${n}`, machine: "m", ...more })) }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("adds up the time between events, without pauses, and counts what ran at the same time once", async () => {
	const data = await get("until=2026-01-06");
	expect(data).toMatchObject({ pause_minutes: 15, timezone: "UTC", seconds: 40 * 60, days: [{ day: "2026-01-05", seconds: 40 * 60 }], projects: [{ project: "shop", seconds: 30 * 60 }, { project: 'blog, "new"', seconds: 20 * 60 }] });
	expect(data.entries).toEqual([{ day: "2026-01-05", project: "shop", seconds: 1800, sessions: 2, prompts: 3 }, { day: "2026-01-05", project: 'blog, "new"', seconds: 1200, sessions: 1, prompts: 1 }]);
});
test("days start at midnight of the given time zone, and filters apply", async () => {
	expect((await get("since=2026-01-06")).error).toBeUndefined();
	expect((await get("project=shop&timezone=Asia/Jakarta")).days).toEqual([{ day: "2026-01-07", seconds: 600 }, { day: "2026-01-05", seconds: 1800 }]);
	expect((await get("project=shop")).days).toEqual([{ day: "2026-01-07", seconds: 600 }, { day: "2026-01-06", seconds: 0 }, { day: "2026-01-05", seconds: 1800 }]);
	expect((await get("client=CODEX")).entries).toHaveLength(1);
	expect((await get("timezone=%2B08")).error).toContain("timezone");
});
test("prints hours and minutes, or a table for a spreadsheet", async () => {
	expect([0, 29, 31, 3599, 36_300].map(length)).toEqual(["0h 00m", "0h 00m", "0h 01m", "1h 00m", "10h 05m"]);
	const range = { since: "2026-01-05T09:00:00Z", until: "2026-01-05T12:00:00Z" };
	const { text } = await hours(config, range, false);
	expect(text).toStartWith("0h 40m on 1 day. Pauses of more than 15 minutes are not counted.\n\n");
	expect(text).toContain("2026-01-05  0h 40m\n  0h 30m  shop  2 sessions, 3 prompts\n  0h 20m  blog, \"new\"  1 session, 1 prompt\n\nProjects\n  0h 30m  shop");
	expect((await hours(config, range, true)).text).toMatch(/^day,project,hours,sessions,prompts\n2026-01-05,shop,0\.50,2,3\n2026-01-05,"blog, ""new""",0\.33,1,1$/);
	expect((await hours(config, { since: "2030-01-01" }, false)).text).toBe("No work is stored in that time.");
});
test("adds the days of a week or a month up", async () => {
	expect(["2026-01-05", "2026-01-11", "2026-01-12", "2026-01-01"].map((d) => periodOf(d, "week"))).toEqual(["2026-01-05", "2026-01-05", "2026-01-12", "2025-12-29"]);
	expect(periodOf("2026-01-05", "month")).toBe("2026-01");
	const range = { since: "2026-01-04T00:00:00Z", until: "2026-01-06T12:00:00Z" };
	const { data, text } = await hours(config, range, false, "week") as { data: any; text: string };
	expect(text).toStartWith("0h 40m on 1 day. Pauses of more than 15 minutes are not counted.\n\nWeek from 2026-01-05  0h 40m on 1 day\n  0h 30m  shop  3 prompts\n  0h 20m  blog, \"new\"  1 prompt\n\nProjects\n");
	expect(data).toMatchObject({ per: "week", periods: [{ start: "2026-01-05", days: 1, seconds: 2400 }] });
	const shop = await hours(config, { since: "2026-01-01", until: "2026-02-01", project: "shop" }, true, "month");
	expect(shop.text).toBe("month,project,hours,prompts\n2026-01,shop,0.67,4");
	expect((await hours(config, { since: "2030-01-01" }, false, "month")).text).toBe("No work is stored in that time.");
});
