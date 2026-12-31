import { expect, test } from "bun:test";
import { changeList, findTask } from "./lists";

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
		for (const [args, message] of [[["done", "rel", "dosc"], "No item"], [["done", "none", "docs"], "no list"], [["finish", "rel", "docs"], "lists knows"], [["done", "rel"], "usage:"]] as const) {
			expect(change(...args)).rejects.toThrow(message);
		}
		expect(changeList({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project: "*" }, ["add", "rel", "x"])).rejects.toThrow("one project");
		await Bun.sleep(50);
		expect(stored).toHaveLength(2);
	} finally { await server.stop(true); }
});
