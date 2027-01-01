import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importFrom } from "./files";
import { markdownIn, nameOf, partsOf } from "./markdown";

const dir = mkdtempSync(join(tmpdir(), "xm-markdown-")), shop = join(dir, "shop");
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, text: string) => { mkdirSync(join(shop, name, ".."), { recursive: true }); writeFileSync(join(shop, name), text); };
put(".git/HEAD", "x");
put("docs/b.md", "# Deploy\nOnly after 18:00\n");
put("docs/a.markdown", "Port 8082");
put("docs/empty.md", " \n");
put("docs/long.md", `${"x".repeat(15_000)}\n\n## Second\n${"y".repeat(15_000)}`);
put("docs/plan.txt", "no");
put("docs/.obsidian/c.md", "no");
put("docs/node_modules/d.md", "no");
symlinkSync(join(shop, "docs/b.md"), join(shop, "docs/link.md"));

test("the Markdown files of a folder, and a name that is the same on every machine", () => {
	expect(markdownIn(join(shop, "docs")).map((f) => f.slice(shop.length + 1))).toEqual(["docs/a.markdown", "docs/b.md", "docs/empty.md", "docs/long.md"]);
	expect(markdownIn(join(shop, "docs/plan.txt"))).toEqual([]);
	expect(nameOf(join(shop, "docs/b.md"))).toBe("shop/docs/b.md");
	expect(nameOf("/nowhere/u/Notes/x.md", "/nowhere/u")).toBe("~/Notes/x.md");
	expect(nameOf("/nowhere/u2/x.md", "/nowhere/u")).toBe("/nowhere/u2/x.md");
});

test("a long text is cut before a heading, an empty line or a new line, and never inside a character", () => {
	expect(partsOf("short", 10)).toEqual(["short"]);
	expect(partsOf("aaaa\n\nbb\n# c\ndd", 13)).toEqual(["aaaa\n\nbb", "# c\ndd"]);
	expect(partsOf("aaaaaa\n\nbbbb\ncccc", 11)).toEqual(["aaaaaa", "bbbb\ncccc"]);
	expect(partsOf("aaaaaa\nbbbb", 8)).toEqual(["aaaaaa", "bbbb"]);
	expect(partsOf("aaa😀b", 4)).toEqual(["aaa", "😀b"]);
});

test("import puts each file in a note of its own, and its current text in the one that is there", async () => {
	const sent: [string, any][] = [], stored = new Set<string>(), deleted = new Set<string>();
	let hidden = false;
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/x/projects") return Response.json({ folders: [] });
		const body = await request.json() as any;
		sent.push([path, body]);
		if (path === "/x/note") return deleted.has(body.id) || !stored.has(body.id) ? Response.json({ error: "session not found" }, { status: 404 }) : Response.json({ session_id: body.id, project: "shop" });
		if (hidden) return Response.json({ inserted: 0, private: 1 });
		const id = body.events[0].session_id, fresh = !stored.has(id);
		stored.add(id);
		return Response.json({ inserted: fresh ? 1 : 0 });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, folder = join(shop, "docs");
	try {
		const dry = await importFrom(config, folder, undefined, true);
		expect(dry.text).toStartWith("3 of 4 Markdown files would become 4 notes of project docs. Nothing was imported.\nPassed over shop/docs/empty.md: it is empty");
		expect(sent).toHaveLength(0);
		expect((await importFrom(config, folder)).data).toMatchObject({ project: "docs", files: 4, added: { events: 4 }, updated: 0, deleted: 0 });
		const added = sent.filter(([path]) => path === "/x/ingest");
		expect(added.map(([, b]) => b.events[0].text.split("\n")[0])).toEqual(["shop/docs/a.markdown", "shop/docs/b.md", "shop/docs/long.md", "shop/docs/long.md, part 2"]);
		expect(added[3]![1].events[0].text).toContain("part 2\n\n## Second\nyyy");
		expect(added[1]).toMatchObject(["/x/ingest", { cwd: folder, events: [{ text: "shop/docs/b.md\n\n# Deploy\nOnly after 18:00", project: "docs", cwd: folder, client: "note", kind: "prompt" }] }]);
		put("docs/b.md", "Any time");
		put("docs/long.md", "short now");
		deleted.add([...stored][0]!);
		sent.length = 0;
		const again = await importFrom(config, folder);
		expect(again.data).toMatchObject({ added: { events: 0 }, updated: 2, deleted: 1 });
		expect(again.text).toContain("2 were there already, with the current text now. 1 was deleted from the memory before, and not added again.");
		const changed = sent.filter(([path, body]) => path === "/x/note" && stored.has(body.id)).map(([, body]) => body);
		expect(changed).toMatchObject([{ id: [...stored][0] }, { id: [...stored][1], text: "shop/docs/b.md\n\nAny time" }, { text: "shop/docs/long.md\n\nshort now" }, { id: [...stored][3], text: "shop/docs/long.md, part 2\n\n(The file has no such part any more.)" }]);
		put("new.md", "One file");
		expect((await importFrom(config, join(shop, "new.md"), undefined, false, "web")).data).toMatchObject({ project: "web", added: { events: 1 } });
		expect(sent.findLast(([path]) => path === "/x/ingest")![1].events[0]).toMatchObject({ project: "web", cwd: null });
		await expect(importFrom(config, folder, undefined, false, "*")).rejects.toThrow("one project");
		hidden = true;
		await expect(importFrom(config, folder)).rejects.toThrow("this folder is private");
		// An export of chats can hold Markdown files too.
		put("docs/conversations.json", "[]");
		expect((await importFrom(config, folder)).data).toMatchObject({ conversations: 0 });
	} finally { await server.stop(true); }
});
