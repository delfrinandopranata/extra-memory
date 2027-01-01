import { expect, test } from "bun:test";
import { calendar } from "./calendar";

const now = new Date("2027-01-01T08:09:10.123Z");

test("open items with a day become all-day events", () => {
	const made = calendar([{ list: "release", state: {}, items: [{ task: "Test, then ship; on\na Mac", status: "todo", due: "2027-01-31" }, { task: "no day" }, { task: "closed", status: "done", due: "2027-01-31" }, { task: "no such day", due: "2027-02-30" }] },
		{ project: "other", list: "x", state: {}, items: [{ task: "b", status: "doing", due: "2027-02-01T10:00:00Z" }] }], "shop", now)!;
	expect(made.events).toBe(2);
	const lines = made.text.split("\r\n");
	expect(lines.slice(0, 4)).toEqual(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//extra-memory//lists//EN", "BEGIN:VEVENT"]);
	expect(lines[4]).toMatch(/^UID:[0-9a-f]{32}@extra-memory$/);
	expect(lines.slice(5, 11)).toEqual(["DTSTAMP:20270101T080910Z", "DTSTART;VALUE=DATE:20270131", "SUMMARY:Test\\, then ship\\; on a Mac", "DESCRIPTION:Project shop\\, list release", "TRANSP:TRANSPARENT", "END:VEVENT"]);
	expect(made.text).toContain("DTSTART;VALUE=DATE:20270201\r\nSUMMARY:b\r\nDESCRIPTION:Project other\\, list x\r\n");
	expect(made.text).toEndWith("END:VEVENT\r\nEND:VCALENDAR");
});

test("an item keeps its UID when its day changes, and has another one in another list", () => {
	const uid = (list: string, due: string) => calendar([{ list, state: {}, items: [{ task: "a", due }] }], "p", now)!.text.match(/UID:(.+)/)![1];
	expect(uid("l", "2027-01-31")).toBe(uid("l", "2027-02-01"));
	expect(uid("l", "2027-01-31")).not.toBe(uid("m", "2027-01-31"));
});

test("long lines are folded at 75 bytes without cutting a character", () => {
	const task = "日本語のテスト🚀".repeat(12), { text } = calendar([{ list: "l", state: {}, items: [{ task, due: "2027-01-31" }] }], "p", now)!;
	for (const l of text.split("\r\n")) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
	expect(text.replaceAll("\r\n ", "")).toContain(`SUMMARY:${task}\r\n`);
});

test("nothing with a day is no calendar", () => { expect(calendar([{ list: "l", state: {}, items: [{ task: "a" }] }], "p", now)).toBeNull(); });
