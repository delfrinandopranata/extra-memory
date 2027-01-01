import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calendar } from "../cli/calendar";
import { changeList, checkboxes, finishedItems, importList, itemsOf } from "../cli/lists";
import { report } from "../cli/report";
import { standup } from "../cli/standup";
import { dayOf, dueNote } from "../client/due";
import { openBuiltIn, type Db } from "./db";
import { comesBack, stepOf, stepText } from "./repeat";
import { handleXm, migrateXm } from "./xm";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, where = { project: "p" };
const write = async (fields: object, today: string, list = "ops") => (await fetch(`${config.url}/x/work-state`, { method: "POST", body: JSON.stringify({ project: "p", list, today, fields }) })).json() as any;
const items = async (list: string) => ((await (await fetch(`${config.url}/x/work-state?project=p&list=${list}&include_closed=true`)).json()) as any).lists[0].items;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-repeat-")); sql = await openBuiltIn(join(dir, "db")); await migrateXm(sql); }, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("knows how often, and passes over what says something else", () => {
	expect(["1w", "2 weeks", "Month", "daily", "3m", "y"].map((e) => stepText(stepOf(e)!))).toEqual(["every week", "every 2 weeks", "every month", "every day", "every 3 months", "every year"]);
	expect(["", "0d", "often", "2 daily", "100d", "constructor", 7, null, undefined].map(stepOf)).toEqual(Array(9).fill(null));
});
test("the next day comes after today, and keeps its place in the week and the month", () => {
	const next = (every: string, due: string | undefined, today: string, more = {}) => comesBack({ every, due, ...more }, today)?.due;
	expect(next("1w", "2027-01-04", "2027-01-05")).toBe("2027-01-11");
	expect(next("1w", "2027-01-04", "2027-01-25")).toBe("2027-02-01");
	expect(next("1w", "2027-01-11", "2027-01-09")).toBe("2027-01-18");
	expect(next("1d", "2026-12-01", "2027-01-05")).toBe("2027-01-06");
	expect(next("2w", undefined, "2027-01-05")).toBe("2027-01-19");
	expect(next("1m", "2027-01-31", "2027-01-31")).toBe("2027-02-28");
	expect(next("1m", "2027-02-28", "2027-02-28", { every_from: "2027-01-31" })).toBe("2027-03-31");
	// Set to another day by hand.
	expect(next("1m", "2027-02-10", "2027-02-10", { every_from: "2027-01-31" })).toBe("2027-03-10");
	expect(next("1y", "2028-02-29", "2028-03-01")).toBe("2029-02-28");
	expect(next("1d", "1970-01-01", "2027-01-05")).toBe("2027-01-06");
	expect(next("1m", "2027-02-30", "2027-03-05")).toBe("2027-04-05");
	expect(next("soon", "2027-01-04", "2027-01-05")).toBeUndefined();
});
test("a done item is open again with its next day, once for a day, until it is dropped", async () => {
	expect(await write({ task: "backup", status: "todo", due: "2027-01-31", every: "1m" }, "2027-01-20")).toMatchObject({ every: "1m" });
	expect(await write({ task: "backup", status: "done" }, "2027-01-31")).toMatchObject({ comes_back: "2027-02-28", lists: [{ items: [{ task: "backup", status: "todo", due: "2027-02-28" }] }] });
	expect((await write({ task: "backup", status: "done", note: "twice" }, "2027-01-31")).comes_back).toBe("2027-02-28");
	expect((await write({ task: "backup", status: "done" }, "2027-02-27")).comes_back).toBe("2027-03-31");
	expect(await items("ops")).toMatchObject([{ note: "twice", status: "todo", done_at: [expect.any(String), expect.any(String)] }]);
	expect((await write({ task: "backup", status: "dropped" }, "2027-02-27")).lists).toEqual([]);
	expect(await write({ task: "once", status: "done" }, "2027-02-27")).not.toHaveProperty("comes_back");
});
test("the command adds such items, and each time that one was done is shown", async () => {
	const today = dayOf(), now = new Date(), tomorrow = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
	expect((await changeList(config, where, ["add", "day", "Water", "plants"], undefined, "day")).change).toBe(`Added: Water plants (due ${today})`);
	const { change, data } = await changeList(config, where, ["done", "day", "water"]);
	expect(change).toBe(`Done: Water plants. It comes back on ${tomorrow}`);
	expect(dueNote(data.lists[0]!.items[0]!)).toBe(` (due ${tomorrow}, every day)`);
	expect((await finishedItems(config, where, {}, "day")).data.finished).toMatchObject([{ task: "Water plants", day: today }]);
	expect((await report(config, { project: "p" })).text).toContain(`- Water plants (${today})`);
	expect((await standup(config, "p")).text).toContain("- Done: Water plants");
	await expect(changeList(config, where, ["done", "day", "water"], undefined, "day")).rejects.toThrow("--every goes with");
	await expect(changeList(config, where, ["add", "day", "x"], undefined, "often")).rejects.toThrow("--every must be");
	await changeList(config, where, ["start", "day", "water"], undefined, "none");
	expect((await changeList(config, where, ["done", "day", "water"])).data.lists).toEqual([]);
});
test("check boxes and calendar files keep how often", async () => {
	const item = { task: "Pay", status: "todo", due: "2999-01-04", every: "2w" }, list = { list: "box", state: {}, items: [item] };
	expect(checkboxes([list])).toBe("## box\n\n- [ ] Pay (due 2999-01-04, every 2 weeks)");
	expect(itemsOf(checkboxes([list]))).toEqual([{ ...item, every: "2 weeks" }]);
	expect(calendar([list], "p")!.text).toContain("DTSTART;VALUE=DATE:29990104\r\nRRULE:FREQ=WEEKLY;INTERVAL=2\r\n");
	expect(calendar([{ ...list, items: [{ ...item, every: "1m", due: "2999-01-31" }] }], "p")!.text).not.toContain("RRULE");
	const read = (text: string) => importList(config, where, "box", "-", false, async () => text);
	expect((await read(checkboxes([list]))).data).toMatchObject({ added: 1 });
	expect((await read(checkboxes([list]))).data).toMatchObject({ added: 0, changed: 0, same: 1 });
	const done = "- [x] Pay (due 2999-01-04, every 2 weeks)";
	expect((await read(done)).data).toMatchObject({ changed: 1 });
	expect((await read(done)).data).toMatchObject({ changed: 0, same: 1 });
	expect((await items("box"))[0]).toMatchObject({ status: "todo", due: "2999-01-18" });
});
