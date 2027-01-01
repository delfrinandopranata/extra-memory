import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { amount, budgetOf, comparedHours, hours, hoursBy, length, pauseOf, periodOf, rateOf, rounded, roundOf, timeBefore, withBudget } from "./hours";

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
test("rounds each day up to whole steps, and adds those up", async () => {
	const range = { since: "2026-01-05T00:00:00Z", until: "2026-01-08T00:00:00Z" }, { data, text } = await hours(config, range, false, undefined, 60, 25);
	// The time over midnight depends on the time zone here: one day of 10 minutes, or none on the first.
	expect(data).toMatchObject({ round_minutes: 25, seconds: 75 * 60, amount: 75, projects: [{ project: "shop", seconds: 75 * 60 }, { project: 'blog, "new"', seconds: 25 * 60 }] });
	expect(text).toStartWith("1h 15m on ");
	expect(text).toContain("Each day is rounded up to steps of 25 minutes.\n");
	expect((await comparedHours(config, { since: "2026-01-06T12:00:00Z", until: "2026-01-08T00:00:00Z" }, undefined, undefined, undefined, 15)).data).toMatchObject({ seconds: 15 * 60, compared: { seconds: 45 * 60 } });
	const given = (seconds: number) => rounded({ seconds, days: [{ day: "x", seconds }], projects: [{ project: "p", seconds }], entries: [{ project: "p", seconds }] }, 15).seconds / 60;
	expect([0, 29, 31, 900, 929, 931, 3900].map(given)).toEqual([0, 0, 15, 15, 15, 30, 75]);
	for (const wrong of ["0", "61", "1.5", "x"]) expect(() => roundOf(wrong)).toThrow("from 1 to 60");
});
test("a longer or shorter pause can count as work", async () => {
	const seconds = async (pause: string) => (await get(`until=2026-01-06&project=shop&pause=${pause}`)).seconds / 60;
	expect([await seconds("5"), await seconds("9"), await seconds("10"), await seconds("39"), await seconds("40"), await seconds("240")]).toEqual([10, 10, 30, 30, 70, 70]);
	for (const wrong of ["0", "241", "1.5", "-5", "x"]) { expect((await get(`pause=${wrong}`)).error).toContain("from 1 to 240"); expect(() => pauseOf(wrong)).toThrow("from 1 to 240"); }
	const range = { since: "2026-01-05T09:00:00Z", until: "2026-01-05T12:00:00Z", project: "shop", pause: pauseOf("040") };
	expect((await hours(config, range, false)).text).toStartWith("1h 10m on 1 day. Pauses of more than 40 minutes are not counted.");
	expect((await comparedHours(config, range)).text).toContain("1h 10m more, it was 0h 00m");
	const old = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ pause_minutes: 15, seconds: 0, days: [], projects: [], entries: [] }) });
	try { await expect(hours({ url: `http://127.0.0.1:${old.port}`, token: "t" }, { pause: "40" }, false)).rejects.toThrow(); } finally { await old.stop(true); }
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
test("shows what the time costs at a rate for an hour", async () => {
	expect([amount(1200, 90), amount(1229, 90), amount(600, 1.01), amount(0, 90)]).toEqual(["30.00", "30.00", "0.17", "0.00"]);
	expect(rateOf("90.50")).toBe(90.5);
	for (const wrong of ["", "0", "-5", "90,50", "1e3", "ten", "1.234"]) expect(() => rateOf(wrong)).toThrow("--rate must be");
	const range = { since: "2026-01-05T09:00:00Z", until: "2026-01-05T12:00:00Z" };
	const { data, text } = await hours(config, range, false, undefined, 90) as { data: any; text: string };
	expect(text).toStartWith("0h 40m on 1 day, 60.00 at 90 an hour. Pauses");
	expect(text).toContain("2026-01-05  0h 40m  60.00\n  0h 30m  45.00  shop  2 sessions, 3 prompts\n");
	expect(data).toMatchObject({ rate: 90, amount: 60, days: [{ amount: 60 }], projects: [{ amount: 45 }, { amount: 30 }], entries: [{ amount: 45 }, { amount: 30 }] });
	expect((await hours(config, range, true, undefined, 90)).text).toStartWith("day,project,hours,sessions,prompts,amount\n2026-01-05,shop,0.50,2,3,45.00\n");
	expect((await hours(config, range, true, "week", 90)).text).toStartWith("week,project,hours,prompts,amount\n2026-01-05,shop,0.50,3,45.00\n");
	expect((await hours(config, range, false, "week", 90)).text).toContain("Week from 2026-01-05  0h 40m on 1 day  60.00\n  0h 30m  45.00  shop  3 prompts\n");
});
test("gives the same time as adding up every gap, whatever the events and the time zone", async () => {
	// Gaps of a few seconds up to an hour, many near 15 minutes, in three projects at once. The numbers look random and are the same in every run.
	let n = 7, at = Date.parse("2026-03-01T20:00:00Z");
	const next = (max: number) => (n = (n * 48271) % 2147483647) % max, PAUSE = 900_000;
	const events = Array.from({ length: 1500 }, (_, i) => ({ uuid: `g-${i}`, session_id: `g-${next(40)}`, project: `gap-${next(3)}`, ts: new Date(at += next(5) ? next(200_000) : 850_000 + next(100_000) * (next(4) ? 1 : 30)).toISOString(), kind: "reply", text: "x", machine: "gaps", client: "gaps" }));
	expect((await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events }) })).ok).toBe(true);
	for (const [zone, offset] of [["UTC", 0], ["Asia/Kathmandu", 345]] as const) {
		const day = (ts: string) => new Date(Date.parse(ts) + offset * 60_000).toISOString().slice(0, 10), together = new Map<string, number>(), own = new Map<string, number>(), last = new Map<string, number>();
		for (const e of events) for (const [sums, key, line] of [[together, day(e.ts), ""], [own, `${day(e.ts)} ${e.project}`, e.project]] as const) {
			const now = Date.parse(e.ts), gap = now - (last.get(line) ?? Number.NEGATIVE_INFINITY);
			sums.set(key, (sums.get(key) ?? 0) + (gap <= PAUSE ? gap : 0));
			last.set(line, now);
		}
		const data = await get(`client=gaps&timezone=${zone}`);
		const rounded = (sums: Map<string, number>) => Object.fromEntries([...sums].map(([k, ms]) => [k, Math.round(ms / 1000)]).sort());
		expect(Object.fromEntries(data.days.map((d: any) => [d.day, d.seconds]).sort())).toEqual(rounded(together));
		expect(Object.fromEntries(data.entries.map((e: any) => [`${e.day} ${e.project}`, e.seconds]).sort())).toEqual(rounded(own));
		expect(data.days.length).toBeGreaterThan(3);
	}
}, 30_000);

test("the time before is as long, or as many whole months", () => {
	expect(timeBefore("2026-01-08T10:00:00.000Z", "2026-01-10T10:00:00.000Z")).toEqual({ since: "2026-01-06T10:00:00.000Z", until: "2026-01-08T10:00:00.000Z" });
	expect(timeBefore("2026-03-01T00:00:00.000Z", "2026-04-01T00:00:00.000Z").since).toBe("2026-02-01T00:00:00.000Z");
	expect(timeBefore("2026-01-01T00:00:00.000Z", "2026-04-01T00:00:00.000Z").since).toBe("2025-10-01T00:00:00.000Z");
	const zone = process.env.TZ;
	try {
		process.env.TZ = "Asia/Jakarta";
		expect(timeBefore("2026-02-28T17:00:00.000Z", "2026-03-31T17:00:00.000Z")).toEqual({ since: "2026-01-31T17:00:00.000Z", until: "2026-02-28T17:00:00.000Z" });
	} finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
	expect(timeBefore("2026-01-08T10:00:00.000Z", null, new Date("2026-01-09T10:00:00Z")).since).toBe("2026-01-07T10:00:00.000Z");
});
test("compares the hours with those of the time before", async () => {
	const range = { since: "2026-01-06T12:00:00Z", until: "2026-01-08T00:00:00Z" };
	const { data, text } = await comparedHours(config, range);
	expect(text).toContain("\n\nCompared with 2026-01-05 00:00 to 2026-01-06 12:00 UTC: 0h 30m less, it was 0h 40m on 1 day\n  0h 20m less  blog, \"new\", it was 0h 20m\n  0h 20m less  shop, it was 0h 30m");
	expect(data.compared).toMatchObject({ seconds: 2400, days: 1, projects: [{ seconds: 0, before: 1200 }, { seconds: 600, before: 1800 }] });
	expect((await comparedHours(config, { since: "2026-01-05", until: "2026-01-06", project: "shop" })).text).toEndWith("Compared with 2026-01-04 00:00 to 2026-01-05 00:00 UTC: 0h 30m more, it was 0h 00m on 0 days");
	expect((await comparedHours(config, { since: "2026-01-06T12:00:00Z", until: "2026-01-07T12:00:00Z", project: "none" })).text).toContain("the same, it was");
});
test("says how much of an agreed time is used", async () => {
	expect([budgetOf("40"), budgetOf("7.5")]).toEqual([40, 7.5]);
	for (const wrong of ["0", "-4", "4h", "", "1e3"]) expect(() => budgetOf(wrong)).toThrow("--budget must be");
	const result = await hours(config, { since: "2026-01-05", until: "2026-01-06" }, false), first = (n: number) => withBudget(result, n).text.split("\n")[0];
	expect(first(1)).toBe("0h 40m of 1h 00m used (66%), 0h 20m left");
	expect(first(0.5)).toBe("0h 40m of 0h 30m used (133%), 0h 10m over");
	expect(withBudget(result, 1)).toMatchObject({ data: { seconds: 2400, budget: { hours: 1, seconds_left: 1200 } }, text: expect.stringContaining(`left\n\n${result.text}`) });
	expect(first(0.01)).toBe("0h 40m of 0h 01m used (4000%), 0h 39m over");
});
test("shows the hours of each tag, AI tool or machine", async () => {
	for (const [id, add] of [["a", ["acme"]], ["b", ["acme", "urgent"]]] as const) await fetch(`${config.url}/x/session/tag`, { method: "POST", body: JSON.stringify({ id, add }) });
	const range = { since: "2026-01-05", until: "2026-01-06" };
	const { data, text } = await hoursBy(config, range, "tag", false, 90);
	expect(data).toMatchObject({ by: "tag", seconds: 2400, groups: [{ name: "acme", seconds: 1800, sessions: 2, prompts: 3, amount: 45 }, { name: "urgent", seconds: 900, sessions: 1, prompts: 1 }, { name: null, seconds: 1200, sessions: 1, prompts: 1 }] });
	expect(text).toBe("0h 40m in all, 60.00 at 90 an hour. Pauses of more than 15 minutes are not counted.\n\n  0h 30m  45.00  #acme  2 sessions, 3 prompts\n  0h 15m  22.50  #urgent  1 session, 1 prompt\n  0h 20m  30.00  without a tag  1 session, 1 prompt\n\nWork at the same time, or with two tags, counts for each, so they can add up to more.");
	expect((await hoursBy(config, range, "tag", true)).text).toBe("tag,hours,sessions,prompts\nacme,0.50,2,3\nurgent,0.25,1,1\n,0.33,1,1");
	expect((await hoursBy(config, range, "machine", false)).data.groups).toEqual([{ name: "m", seconds: 2400, sessions: 3, prompts: 4 }]);
	expect((await hoursBy(config, range, "client", false)).data.groups.map((g) => g.name)).toContain("codex");
	expect((await hoursBy(config, { ...range, project: "shop", pause: "40" }, "tag", false)).data.groups[0]).toMatchObject({ name: "acme", seconds: 70 * 60 });
	expect((await hoursBy(config, { since: "2030-01-01" }, "tag", false)).text).toBe("No work is stored in that time.");
	expect((await get("by=mood")).error).toContain("by must be");
});
test("shows the sessions that took the most time", async () => {
	await fetch(`${config.url}/x/session/name`, { method: "POST", body: JSON.stringify({ id: "c", name: "=write\nposts" }) });
	const range = { since: "2026-01-05", until: "2026-01-06" }, { data, text } = await hoursBy(config, range, "session", false, 90);
	expect(data.groups).toEqual([{ name: "c", seconds: 1200, sessions: 1, prompts: 1, amount: 30, project: 'blog, "new"', title: expect.stringMatching(/^=write\sposts$/) }, { name: "a", seconds: 1200, sessions: 1, prompts: 2, amount: 30, project: "shop", title: "text 0" }, { name: "b", seconds: 900, sessions: 1, prompts: 1, amount: 22.5, project: "shop", title: "text 2" }].sort((x, y) => y.seconds - x.seconds || x.name.localeCompare(y.name)));
	expect(text).toContain("\n  0h 15m  22.50  shop  text 2  1 prompt\n    session b\n");
	expect((await hoursBy(config, range, "session", true)).text).toContain(`\nc,"blog, ""new""",'=write posts,0.33,1,1`);
});
