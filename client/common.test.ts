import { expect, test } from "bun:test";
import { dayStart } from "./common";

test("today and yesterday start at midnight on this machine, also across a month and a change of the clock", () => {
	const now = new Date(2027, 2, 1, 15, 30);
	expect(dayStart("today", now)).toBe(new Date(2027, 2, 1).toISOString());
	expect(dayStart(" Yesterday", now)).toBe(new Date(2027, 1, 28).toISOString());
	const summer = new Date(2027, 2, 29, 9); // the day after the clock changes in Europe
	expect(new Date(dayStart("yesterday", summer)).getHours()).toBe(0);
	expect([dayStart("7d"), dayStart("2026-12-01"), dayStart(undefined), dayStart(5)]).toEqual(["7d", "2026-12-01", undefined, 5]);
});
