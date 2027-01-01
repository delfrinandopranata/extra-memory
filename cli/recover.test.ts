import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { applied, lostFiles, recover, recoverInto, stepsOf } from "./recover";

const json = (o: object) => JSON.stringify(o);

test("reads what a call does to a file, by the names of the different AI tools", () => {
	expect(stepsOf("Write", json({ file_path: "a", content: "x\n" }))).toEqual([{ path: "a", kind: "write", text: "x\n" }]);
	expect(stepsOf("str_replace_editor", json({ command: "create", path: "a", file_text: "x" }))).toEqual([{ path: "a", kind: "write", text: "x" }]);
	expect(stepsOf("Edit", json({ file_path: "a", old_string: "x", new_string: "$&", replace_all: true }))).toEqual([{ path: "a", kind: "edit", edits: [{ from: "x", to: "$&", all: true }] }]);
	expect(stepsOf("edit", json({ path: "a", edits: [{ oldText: "x", newText: "y" }, { oldText: "z", newText: "" }] }))).toMatchObject([{ kind: "edit", edits: [{ from: "x", to: "y" }, { from: "z", to: "" }] }]);
	expect(stepsOf("Edit", json({ file_path: "a", old_string: "", new_string: "new" }))).toEqual([{ path: "a", kind: "write", text: "new" }]);
	expect(stepsOf("edit_file", json({ target_file: "a", code_edit: "// ... existing code ..." }))).toEqual([{ path: "a", kind: "unknown" }]);
	expect(stepsOf("str_replace_editor", json({ command: "view", path: "a" }))).toEqual([]);
	expect(stepsOf("str_replace_editor", json({ command: "insert", path: "a", insert_line: 1, new_str: "x" }))).toEqual([{ path: "a", kind: "unknown" }]);
	expect(stepsOf("append", json({ path: "a", content: "x" }))).toEqual([{ path: "a", kind: "unknown" }]);
	expect(stepsOf("delete_file", json({ path: "a" }))).toEqual([{ path: "a", kind: "delete" }]);
	expect(stepsOf("Edit", '{"file_path":"a","old_string":"x","new_string":"yy…')).toEqual([{ path: "a", kind: "unknown" }]);
	expect(stepsOf("Write", '{"file_path":"a","content":"yy…')).toEqual([{ path: "a", kind: "write", text: "yy" }]);
});
test("reads a patch", () => {
	const patch = "*** Begin Patch\n*** Add File: a\n+one\n+\n+two\n*** Update File: b\n@@ fn()\n one\n-two\n+2\n\n@@\n-x\n*** Delete File: c\n*** End Patch\n";
	const steps = [{ path: "a", kind: "write", text: "one\n\ntwo\n" }, { path: "b", kind: "edit", edits: [{ from: "one\ntwo", to: "one\n2", all: false }, { from: "x", to: "", all: false }] }, { path: "c", kind: "delete" }];
	expect(stepsOf("apply_patch", patch)).toEqual(steps as never);
	expect(stepsOf("apply_patch", json({ input: patch }))).toEqual(steps as never);
});
test("an edit counts only where it has exactly one place, or is meant for all", () => {
	expect(applied("a b a", [{ from: "b", to: "$&$1", all: false }])).toBe("a $&$1 a");
	expect(applied("a b a", [{ from: "a", to: "c", all: false }])).toBeNull();
	expect(applied("a b a", [{ from: "a", to: "$&c", all: true }])).toBe("$&c b $&c");
	expect(applied("a", [{ from: "a", to: "b", all: false }, { from: "x", to: "y", all: false }])).toBeNull();
});

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-recover-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const write = (file_path: string, content: string) => json({ file_path, content }), edit = (file_path: string, old_string: string, new_string: string) => json({ file_path, old_string, new_string });
	const rows: [string, string, string, string, string?][] = [
		["s-1", "10:00", "Write", write("/w/shop/src/a.ts", "zero\n")], ["s-1", "10:01", "Write", write("/w/shop/src/a.ts", "one\ntwo\n")],
		["s-2", "10:02", "Edit", edit("/w/shop/src/a.ts", "two", "2")], ["s-1", "10:03", "Edit", edit("src/a.ts", "one", "1")], ["s-2", "10:04", "Edit", edit("/w/shop/src/a.ts", "gone", "x")],
		["s-2", "10:05", "Write", write("/w/shop/src/b/a.ts", "other")], ["s-2", "10:06", "delete_file", json({ path: "/w/shop/src/a.ts" })], ["s-3", "10:07", "Edit", edit("/w/shop/src/a.ts", "q", "r"), "box"],
		["s-2", "10:08", "Edit", edit("/w/shop/src/c.ts", "q", "r")], ["s-2", "10:09", "Write", '{"file_path":"/w/shop/long.ts","content":"start…']];
	const response = await fetch(`${config.url}/x/ingest`, { method: "POST", body: json({ events: rows.map(([session_id, at, tool, text, machine = "m"], n) => ({ uuid: `r-${n}`, session_id, project: "shop", cwd: "/w/shop", client: "codex", ts: `2026-01-01T${at}:00Z`, kind: "tool", tool, text, machine })) }) });
	expect(response.status).toBe(200);
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("puts a file together from the last full text and the changes after it, over several sessions", async () => {
	const { data, text, notes } = await recover(config, "src/a.ts", { project: "shop" });
	expect(data).toMatchObject({ text: "1\n2\n", copy: "m:/w/shop/src/a.ts", written: "2026-01-01T10:01:00.000Z", changed: "2026-01-01T10:03:00.000Z", deleted: "2026-01-01T10:06:00.000Z", session_id: "s-1", changes: 2, missing: 1, complete: false });
	expect(text).toBe("1\n2");
	expect(notes).toHaveLength(4);
	expect(notes[1]).toContain("deleted 2026-01-01 10:06");
	expect(notes[2]).toStartWith("1 later change did not fit and is not in it");
	expect(notes[3]).toContain("box:/w/shop/src/a.ts");
});
test("gives the text as it was before a time", async () => {
	expect((await recover(config, "src/a.ts", { project: "shop", until: "2026-01-01T10:03:00.000Z" })).data).toMatchObject({ text: "one\n2\n", deleted: null, complete: true });
	expect((await recover(config, "src/a.ts", { project: "shop", until: "2026-01-01T10:01:00.000Z" })).data.text).toBe("zero\n");
});
test("says what it cannot give", async () => {
	await expect(recover(config, "src/none.ts", { project: "shop" })).rejects.toThrow("No stored session changed src/none.ts");
	await expect(recover(config, "src/c.ts", { project: "shop" })).rejects.toThrow("in full");
	const { data, notes } = await recover(config, "long.ts", { project: "shop" });
	expect(data).toMatchObject({ text: "start", cut: true, complete: false });
	expect(notes.join("\n")).toContain("Not complete");
});
test("lists the files that were changed and are not here", async () => {
	const repo = join(dir, "repo");
	await Bun.write(join(repo, ".git/HEAD"), ""); await Bun.write(join(repo, "src/c.ts"), ""); await Bun.write(join(repo, "sub/x"), "");
	const { data, text } = await lostFiles(config, { project: "shop" }, join(repo, "sub"));
	expect(data).toMatchObject({ folder: repo, looked_at: 4 });
	expect(data.files.map((f) => f.path)).toEqual(["long.ts", "src/a.ts", "src/b/a.ts"]);
	expect(text).toContain("2026-01-01 10:07  ../src/a.ts");
	for (const path of ["long.ts", "src/a.ts", "src/b/a.ts"]) await Bun.write(join(repo, path), "");
	expect((await lostFiles(config, { project: "shop" }, repo)).text).toBe(`Every file that an AI changed is in ${repo}.`);
	expect((await lostFiles(config, { project: "nothing" }, repo)).text).toContain("No stored session");
});
test("writes the files that are gone into a new folder, and never over another one", async () => {
	const here = join(dir, "empty"), out = join(here, "out");
	await Bun.write(join(here, ".git/HEAD"), "");
	const { data, text } = await recoverInto(config, undefined, "out", { project: "shop" }, here);
	expect(data.failed).toEqual([{ path: "src/c.ts", reason: expect.stringContaining("in full") }]);
	expect(data.files.map((f) => [f.path, f.complete])).toEqual([[join(out, "long.ts"), false], [join(out, "src/a.ts"), false], [join(out, "src/b/a.ts"), true]]);
	expect(await Bun.file(join(out, "src/a.ts")).text()).toBe("1\n2\n");
	expect(text).toStartWith(`Wrote 3 files into ${out}, 2 of them not complete.`);
	await expect(recoverInto(config, "src/a.ts", "out", { project: "shop" }, here)).rejects.toThrow("not empty");
	expect((await recoverInto(config, "src/b/a.ts", "one", { project: "shop" }, here)).data.files).toHaveLength(1);
	expect(await Bun.file(join(here, "one/src/b/a.ts")).text()).toBe("other");
});
test("a stored path never leads out of the folder", async () => {
	const write = json({ file_path: "../../evil.ts", content: "x" }), session = { session_id: "e", project: "shop", machine: "m", client: null, cwd: null, first_ts: "2026-01-01T10:00:00Z", last_ts: "2026-01-01T10:00:00Z" };
	const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => Response.json(new URL(request.url).pathname === "/x/files" ? { total: 1, files: [{ path: "../../evil.ts", changes: 1, last_ts: session.last_ts, session_id: "e" }] }
		: new URL(request.url).pathname === "/x/file" ? { sessions: [session] } : { session, total: 1, next_offset: null, events: [{ uuid: "e1", ts: session.last_ts, kind: "tool", tool: "Write", text: write, length: write.length }] }) });
	try {
		const { data } = await recoverInto({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, undefined, "a/b/safe", {}, join(dir, "empty"));
		expect(data).toMatchObject({ files: [], failed: [{ path: "../../evil.ts", reason: "Its path leads out of the folder." }] });
		expect(await Bun.file(join(dir, "empty/a/evil.ts")).exists()).toBe(false);
	} finally { await memory.stop(true); }
});
