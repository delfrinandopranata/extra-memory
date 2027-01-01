import { expect, test } from "bun:test";
import { changeList, dueDay, findTask } from "./lists";

test("an item is found by its exact text first, else by words that only it contains", () => {
	const tasks = ["Test", "Test on a Mac", "Write docs"];
	expect(findTask(tasks, "Test")).toBe("Test");
	expect(findTask(tasks, "mac")).toBe("Test on a Mac");
	expect(() => findTask(tasks, "test")).toThrow("2 items contain");
	expect(() => findTask(tasks, "nope")).toThrow("No item contains");
});

test("add stores a new item, done closes the one that is meant, and a typing mistake stores nothing", async () => {
	const stored: any[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		if (request.method === "POST") stored.push(await request.json());
		return Response.json({ project: "p", lists: new URL(request.url).searchParams.get("list") === "none" ? [] : [{ list: "rel", state: {}, items: [{ task: "Write docs", status: "todo" }] }] });
	} });
	const change = (...args: string[]) => changeList({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project: "p" }, args);
	try {
		expect((await change("add", "rel", "Tag", "it")).change).toBe("Added: Tag it");
		expect((await change("done", "rel", "docs")).change).toBe("Done: Write docs");
		expect(stored.map((s) => [s.list, s.fields])).toEqual([["rel", { task: "Tag it", status: "todo" }], ["rel", { task: "Write docs", status: "done" }]]);
		const add = (due: string) => changeList({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project: "p" }, ["add", "rel", "x"], due);
		expect((await add("2999-01-31")).change).toBe("Added: x (due 2999-01-31)");
		await add("none");
		expect(stored.splice(2).map((s) => s.fields)).toEqual([{ task: "x", status: "todo", due: "2999-01-31" }, { task: "x", status: "todo", due: null }]);
		for (const [args, message] of [[["done", "rel", "dosc"], "No item"], [["done", "none", "docs"], "no list"], [["finish", "rel", "docs"], "lists knows"], [["done", "rel"], "usage:"]] as const) {
			expect(change(...args)).rejects.toThrow(message);
		}
		expect(changeList({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project: "*" }, ["add", "rel", "x"])).rejects.toThrow("one project");
		await Bun.sleep(50);
		expect(stored).toHaveLength(2);
	} finally { await server.stop(true); }
});

test("a day can be given in several ways, and must exist", () => {
	const now = new Date(2026, 11, 30, 23, 0);
	expect(["today", "tomorrow", "3d", "1w", "2026-01-01"].map((d) => dueDay(d, now))).toEqual(["2026-12-30", "2026-12-31", "2027-01-02", "2027-01-06", "2026-01-01"]);
	for (const wrong of ["2027-02-30", "friday", "3h", ""]) expect(() => dueDay(wrong, now)).toThrow("--due must be");
});
