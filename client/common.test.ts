import { expect, test } from "bun:test";
import { dayStart, periodAt } from "./common";

test("today and yesterday start at midnight on this machine, also across a month and a change of the clock", () => {
	const now = new Date(2027, 2, 1, 15, 30);
	expect(dayStart("today", now)).toBe(new Date(2027, 2, 1).toISOString());
	expect(dayStart(" Yesterday", now)).toBe(new Date(2027, 1, 28).toISOString());
	const summer = new Date(2027, 2, 29, 9); // the day after the clock changes in Europe
	expect(new Date(dayStart("yesterday", summer)).getHours()).toBe(0);
	expect([dayStart("7d"), dayStart("2026-12-01"), dayStart(undefined), dayStart(5)]).toEqual(["7d", "2026-12-01", undefined, 5]);
});
test("a day, week, month or year has its start and end on this machine, and no end while it goes on", () => {
	const now = new Date(2027, 0, 3, 15); // a Sunday
	const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString();
	for (const [text, since, until] of [
		["today", day(2027, 1, 3)], ["Yesterday", day(2027, 1, 2), day(2027, 1, 3)], ["this-week", day(2026, 12, 28)], ["last week", day(2026, 12, 21), day(2026, 12, 28)],
		["this-month", day(2027, 1, 1)], ["last-month", day(2026, 12, 1), day(2027, 1, 1)], ["this-year", day(2027, 1, 1)], ["last-year", day(2026, 1, 1), day(2027, 1, 1)],
		["2025", day(2025, 1, 1), day(2026, 1, 1)], ["2026-12", day(2026, 12, 1), day(2027, 1, 1)], ["2024-02-29", day(2024, 2, 29), day(2024, 3, 1)], ["2027", day(2027, 1, 1)],
	]) expect(periodAt(text, now)).toEqual(until === undefined ? { since } : { since, until });
	for (const wrong of ["", "7d", "last", "2026-13", "2026-00", "2026-02-30", "2026-1", "next-week"]) expect(periodAt(wrong, now)).toBeNull();
	expect(periodAt("this-week", new Date(2027, 0, 4, 1))).toEqual({ since: day(2027, 1, 4) }); // a Monday
});
