import { expect, test } from "bun:test";
import { renderContext } from "./hook";
import { byDue, dayOf, dueNote } from "./due";

test("says when an item is due, and not for closed ones or what is no day", () => {
	const note = (due: unknown, status?: string) => dueNote({ task: "x", due, status }, "2027-01-10");
	expect(["2027-01-31", "2027-01-10", "2027-01-09", "2027-01-31T10:00:00Z"].map((d) => note(d))).toEqual([" (due 2027-01-31)", " (due today)", " (overdue since 2027-01-09)", " (due 2027-01-31)"]);
	expect([note("soon"), note(null), note(5), note("2027-01-09", "done")]).toEqual(["", "", "", ""]);
	expect(dayOf(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
});
test("what is due first comes first, also for a new session", () => {
	const items = [{ task: "a" }, { task: "b", due: "2999-02-01" }, { task: "c" }, { task: "d", due: "2999-01-01" }];
	expect(byDue(items).map((i) => i.task)).toEqual(["d", "b", "a", "c"]);
	const text = renderContext({ project: "shop", sessions: [], work_state: [{ list: "rel", state: {}, items }] });
	expect(text).toContain("  - [todo] d (due 2999-01-01)\n  - [todo] b (due 2999-02-01)\n  - [todo] a\n");
});
