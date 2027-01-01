import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clip, MAX_TOOL } from "../client/events";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { changesOf, diffLines, readPartial, sessionChanges } from "./changes";
import { fileHistory } from "./history";

const of = (tool: string, input: unknown) => changesOf(tool, typeof input === "string" ? input : JSON.stringify(input));

test("a diff shows what differs, with the lines around it", () => {
	expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([" a", "-b", "+x", " c"]);
	expect(diffLines("", "new\nfile\n")).toEqual(["+new", "+file"]);
	expect(diffLines("same", "same")).toEqual([]);
	const long = Array.from({ length: 20 }, (_, i) => `l${i}`);
	expect(diffLines(long.join("\n"), long.map((l) => (l === "l0" || l === "l19" ? "x" : l)).join("\n"))).toEqual(["-l0", "+x", " l1", " l2", " l3", "@@", " l16", " l17", " l18", "-l19", "+x"]);
	expect(diffLines(long.join("\n"), long.map((l) => (l === "l10" ? "x" : l)).join("\n"))).toEqual([" l7", " l8", " l9", "-l10", "+x", " l11", " l12", " l13"]);
});
test("the input of every AI tool gives the same change", () => {
	const change = [{ path: "a.ts", lines: ["-old", "+new"] }];
	for (const [tool, input] of [["Edit", { file_path: "a.ts", old_string: "old", new_string: "new" }], ["edit", { filePath: "a.ts", oldString: "old", newString: "new" }],
		["str_replace_editor", { command: "str_replace", path: "a.ts", old_str: "old", new_str: "new" }], ["edit", { path: "a.ts", edits: [{ oldText: "old", newText: "new" }] }],
		["apply_patch", "*** Begin Patch\n*** Update File: a.ts\n-old\n+new\n*** End Patch"], ["apply_patch", { input: "*** Begin Patch\n*** Update File: a.ts\n-old\n+new\n*** End Patch" }],
		["edit", { input: "@@:open a.ts\n@@:find\nold\n@@:rep\nnew" }], ["edit_file", { path: "a.ts", diff: "-old\n+new" }]] as [string, unknown][]) expect(of(tool, input)).toEqual(change);
	for (const [tool, input] of [["string_replace", { path: "a.ts", old_str: "old", new_str: "new" }], ["diff_edit", { path: "a.ts", diff: "-old\n+new" }]] as [string, unknown][]) expect(of(tool, input)).toEqual(change); // Nanocoder
	expect(of("edit_notebook", { path: "a.ipynb", operation: "insert", source: "x" })).toEqual([{ path: "a.ipynb", lines: ["+x"] }]);
	expect(of("Write", { file_path: "a.ts", content: "x\ny" })).toEqual([{ path: "a.ts", lines: ["+x", "+y"] }]);
	expect(of("MultiEdit", { file_path: "a.ts", edits: [{ old_string: "1", new_string: "2" }, { old_string: "3", new_string: "4" }] })).toEqual([{ path: "a.ts", lines: ["-1", "+2", "@@", "-3", "+4"] }]);
	expect(of("apply_patch", "*** Begin Patch\n*** Delete File: a.ts\n*** Update File: b.ts\n*** Move to: c.ts\n@@ f\n x\n*** End Patch")).toEqual([{ path: "a.ts", lines: ["(the file was deleted)"] }, { path: "b.ts", lines: ["(moved to c.ts)", "@@ f", " x"] }]);
	expect(of("delete_file", { target_file: "a.ts" })[0]!.lines).toEqual(["(the file was deleted)"]);
	for (const input of [{ command: "view", path: "a.ts" }, {}, "null", "{{{", "[1]"]) expect(of("editor", input)).toEqual([]);
});
test("JSON that stops anywhere is read as far as it goes", () => {
	const text = JSON.stringify({ file_path: "src/ü.ts", n: 12, all: true, edits: [{ old_string: "a\n\"b\"", new_string: "\u0007c\\" }], last: null });
	for (let n = 1; n <= text.length; n++) expect(readPartial(text.slice(0, n))).not.toBeNull();
	expect(readPartial(text)).toEqual(JSON.parse(text));
	expect(readPartial(text.slice(0, text.indexOf("c\\")))).toMatchObject({ file_path: "src/ü.ts", edits: [{ new_string: "\u0007" }] });
});

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-changes-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const call = (n: number, tool: string, input: object) => ({ uuid: `s:${n}`, session_id: "sess-1", project: "shop", cwd: "/home/u/shop", ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind: "tool", tool, text: clip(JSON.stringify(input), MAX_TOOL), machine: "m" });
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [
		call(1, "Edit", { file_path: "/home/u/shop/src/a.ts", old_string: "1", new_string: "2" }), call(2, "Read", { file_path: "/home/u/shop/src/a.ts" }),
		call(3, "Write", { file_path: "/home/u/shop/b.md", content: `${"word ".repeat(10)}\n`.repeat(500) }),
	] }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("the changes of a stored session, all or of some files", async () => {
	const all = await sessionChanges(config, "sess", []);
	expect(all.text).toStartWith("Session sess-1, project shop: 2 changes in 2 files\n\n2026-01-01 00:01  src/a.ts\n-1\n+2\n\n2026-01-01 00:03  b.md\n+word word");
	expect(all.text).toEndWith("(the rest was not stored)\n\nThe memory stores the first 20,000 characters of a change, and before 2.119.0 the first 1,500: 1 of these changes is longer.");
	expect((await sessionChanges(config, "sess", ["SRC"])).data).toEqual({ session_id: "sess-1", project: "shop", changes: [{ ts: expect.any(String), event: "s:1", tool: "Edit", path: "src/a.ts", cut: false, diff: "-1\n+2" }] });
	expect((await sessionChanges(config, "sess", ["nothing"])).text).toContain("changed no file");
});
test("how one file changed, session by session, without other files of the same ending", async () => {
	const call = (session_id: string, n: number, path: string, to: string) => ({ uuid: `${session_id}:${n}`, session_id, project: "shop", cwd: "/home/u/shop", ts: new Date(Date.UTC(2026, 0, 2, n)).toISOString(), kind: "tool", tool: "Edit", text: JSON.stringify({ file_path: path, old_string: "0", new_string: to }), machine: "m" });
	const prompt = (session_id: string) => ({ ...call(session_id, 0, "", ""), uuid: `${session_id}:p`, kind: "prompt", tool: null, text: `ask ${session_id}` });
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [prompt("one-1"), prompt("two-1"),
		call("one-1", 1, "/home/u/shop/lib/x.ts", "first"), call("one-1", 2, "/home/u/shop/lib/max.ts", "other"), call("two-1", 3, "lib/x.ts", "second"), call("two-1", 4, "/home/u/shop/lib/x.ts", "third")] }) });
	const { data, text } = await fileHistory(config, "lib/x.ts", { project: "shop", changed: "true" }, true) as { data: any; text: string };
	expect(data.sessions.map((s: any) => [s.session_id, s.diffs.map((d: any) => d.diff)])).toEqual([["two-1", ["-0\n+second", "-0\n+third"]], ["one-1", ["-0\n+first"]]]);
	expect(text).toContain("changed it 2 times\n  ask two-1\n  session two-1\n  event two-1:4\n\n2026-01-02 03:00  lib/x.ts\n-0\n+second\n\n2026-01-02 04:00");
	expect(text).toEndWith("2026-01-02 01:00  lib/x.ts\n-0\n+first");
	expect((await fileHistory(config, "lib/none.ts", { project: "shop", changed: "true" }, true)).text).toContain("No session changed");
});
