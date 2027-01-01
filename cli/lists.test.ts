import { expect, test } from "bun:test";
import { changeList, checkboxes, dueDay, editItem, findTask, finishedItems, importList, itemsOf, moveItem } from "./lists";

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

test("check boxes are read in each form, and written so that they are read again", () => {
	expect(itemsOf("# Plan\n- [ ] Test\r\n  * [x] Write *docs*\n1. [/] Ship (due 2027-01-31)\n- [-] Old\n- [ ]\n- no box\n[ ] none\n- [ ] Pay (overdue since 2026-12-01)\n- [x] Test")).toEqual([
		{ task: "Test", status: "done", due: null }, { task: "Write *docs*", status: "done", due: null }, { task: "Ship", status: "doing", due: "2027-01-31" }, { task: "Old", status: "dropped", due: null }, { task: "Pay", status: "todo", due: "2026-12-01" }]);
	const text = checkboxes([{ project: "shop", list: "rel", state: {}, items: [{ task: "a\nb" }, { task: "c", status: "doing", due: "2027-01-31" }] }]);
	expect(text).toBe("## shop: rel\n\n- [/] c (due 2027-01-31)\n- [ ] a b");
	expect(itemsOf(text)).toHaveLength(2);
});
test("an import sends only what is new or other, and passes over what was finished before", async () => {
	const sent: any[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		if (request.method === "POST") sent.push(await request.json());
		return Response.json({ project: "p", lists: [{ list: "rel", state: {}, items: [{ task: "Test", status: "todo" }, { task: "Two\nlines", status: "todo", due: "2027-01-01" }, { task: "Same", status: "done" }] }] });
	} });
	const run = (text: string, dryRun = false, project = "p") => importList({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project }, "rel", "-", dryRun, async () => text);
	const text = "- [x] Test\n- [ ] Two lines\n- [x] Same\n- [ ] New (due 2027-02-01)\n- [x] Long ago";
	try {
		expect((await run(text, true)).data).toMatchObject({ added: 1, changed: 2, same: 1, closed: 1 });
		expect(sent).toEqual([]);
		expect((await run(text)).text).toBe('Added 1 and changed 2 in list "rel" of project p. Already the same: 1. Finished, and not in the list: 1, passed over.');
		expect(sent.map((s) => s.fields)).toEqual([{ task: "Test", status: "done" }, { task: "Two\nlines", status: "todo", due: null }, { task: "New", status: "todo", due: "2027-02-01" }]);
		await expect(run("nothing")).rejects.toThrow("no item with a check box");
		await expect(run(text, false, "*")).rejects.toThrow("one project");
	} finally { await server.stop(true); }
});
test("edit finds the item by its words, and sends its exact text with the new one", async () => {
	const sent: [string, any][] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const url = new URL(request.url);
		if (request.method !== "POST") return Response.json({ project: "p", lists: url.searchParams.get("list") === "none" ? [] : [{ list: "rel", state: {}, items: [{ task: "Write docs" }, { task: "Write code" }] }] });
		const body = await request.json() as any;
		sent.push([url.pathname, body]);
		return Response.json({ project: "p", task: body.task, to: body.to, lists: [] });
	} });
	const edit = (args: string[], to?: string, project = "p") => editItem({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project }, args, to);
	try {
		expect((await edit(["rel", "DOCS"], " Write the docs ")).change).toBe("Changed: Write docs\n     to: Write the docs");
		expect(sent).toEqual([["/x/work-state/rename", { project: "p", list: "rel", task: "Write docs", to: "Write the docs" }]]);
		await expect(edit(["rel", "write"], "x")).rejects.toThrow("2 items contain");
		await expect(edit(["none", "docs"], "x")).rejects.toThrow("no list");
		await expect(edit(["rel", "docs"])).rejects.toThrow("usage:");
		await expect(edit(["rel", "docs"], "x", "*")).rejects.toThrow("one project");
		expect(sent).toHaveLength(1);
	} finally { await server.stop(true); }
});
test("move finds the item by its words, and rename takes the whole list", async () => {
	const sent: any[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		if (request.method !== "POST") return Response.json({ project: "p", lists: new URL(request.url).searchParams.get("list") === "none" ? [] : [{ list: "rel", state: {}, items: [{ task: "Write docs" }, { task: "Write code" }] }] });
		const body = await request.json() as any;
		sent.push([new URL(request.url).pathname, body]);
		return Response.json({ project: "p", to: body.to, lists: [] });
	} });
	const move = (args: string[], to?: string, project = "p") => moveItem({ url: `http://127.0.0.1:${server.port}`, token: "t" }, { project }, args, to);
	try {
		expect((await move(["move", "rel", "docs"], "later")).change).toBe("Moved to later: Write docs");
		expect((await move(["rename", "rel"], "2027")).change).toBe("Renamed: rel to 2027");
		expect(sent).toEqual([["/x/work-state/move", { project: "p", list: "rel", task: "Write docs", to: "later" }], ["/x/work-state/move", { project: "p", list: "rel", to: "2027" }]]);
		for (const [args, to, message] of [[["move", "rel"], "x", "usage:"], [["rename", "rel", "docs"], "x", "usage:"], [["move", "rel", "docs"], undefined, "usage:"], [["move", "rel", "write"], "x", "2 items"], [["rename", "none"], "x", "no list"]] as [string[], string | undefined, string][]) await expect(move(args, to)).rejects.toThrow(message);
		await expect(move(["rename", "rel"], "x", "*")).rejects.toThrow("one project");
		expect(sent).toHaveLength(2);
	} finally { await server.stop(true); }
});

test("shows what was finished in a time, by day, the newest first", async () => {
	const at = (day: number, hour: number) => new Date(2027, 0, day, hour).toISOString(), asked: string[] = [];
	const lists = [{ project: "shop", list: "rel", state: {}, items: [{ task: "tag it", status: "done", updated: at(5, 9) }, { task: "open", status: "todo", updated: at(5, 9) }, { task: "old", status: "done", updated: at(1, 9) }] }, { project: "blog", list: "posts", state: {}, items: [{ task: "write", status: "Done", updated: at(5, 11) }, { task: "no", status: "dropped", updated: at(5, 9) }, { task: "plan", status: "done", updated: at(4, 23) }] }];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const q = new URL(request.url).searchParams; asked.push(String(q));
		return Response.json(q.get("project") === "*" ? { project: null, lists } : { project: "shop", lists: [{ ...lists[0], project: undefined }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, now = new Date(2027, 0, 6, 12);
	try {
		const all = await finishedItems(config, { project: "*" }, { since: "2d" }, undefined, now);
		expect(all.text).toBe("2027-01-05  2 finished\n  blog  posts: write\n  shop  rel: tag it\n\n2027-01-04  1 finished\n  blog  posts: plan");
		expect(all.data.finished[0]).toEqual({ project: "blog", list: "posts", task: "write", finished: at(5, 11), day: "2027-01-05" });
		expect((await finishedItems(config, { project: "shop" }, {}, "rel", now)).text).toBe("2027-01-05  1 finished\n  rel: tag it\n\n2027-01-01  1 finished\n  rel: old");
		expect(asked.at(-1)).toBe("project=shop&list=rel&include_closed=true");
		expect((await finishedItems(config, { project: "shop" }, { since: "2026-12-01", until: at(1, 9) }, undefined, now)).text).toBe("No item was finished in that time in project shop.");
		expect((await finishedItems(config, { project: "shop" }, { since: "2026-12-01T10:00", until: "2026-12-02T10:00+07:00" }, undefined, now)).data).toMatchObject({ since: "2026-12-01T10:00:00.000Z", until: "2026-12-02T03:00:00.000Z" });
		await expect(finishedItems(config, { project: "shop" }, { since: "soon" }, undefined, now)).rejects.toThrow("--since must be like");
	} finally { await server.stop(true); }
});
