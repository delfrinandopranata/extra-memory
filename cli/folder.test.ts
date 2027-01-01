import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { exportMarkdown, fileName } from "./folder";
import { OldMemoryError } from "./usage";

let dir: string, sql: Db, old = false;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
	const { pathname } = new URL(request.url), response = await handleXm(sql, request, pathname);
	if (!old) return response;
	const { next_offset: _, ...rest } = await response.json() as Record<string, unknown>;
	return Response.json(rest);
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const store = (events: object[]) => handleXm(sql, new Request("http://x/x/ingest", { method: "POST", body: JSON.stringify({ events }) }), "/x/ingest");
const event = (n: number, session: string, more = {}) => ({ uuid: `f${n}`, session_id: session, project: "shop", ts: new Date(1.7e12 + n * 60_000).toISOString(), kind: "prompt", text: `question ${n}`, machine: "m", ...more });

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-folder-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await store([...Array.from({ length: 105 }, (_, n) => event(n, `s${n}`)), event(200, "odd", { project: "../a/b", text: "../../etc: \"x\"?" })]);
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("a name works on every file system and stays in its folder", () => {
	expect(fileName("../../a/b", 50)).toBe("a b");
	expect(fileName("fix: \"it\"\n<now>?", 50)).toBe("fix it now");
	expect(fileName("..", 50)).toBe("session");
	expect(fileName("修复错误 now", 4)).toBe("修复错误");
});
test("every session gets a file, and a second run writes only what went on", async () => {
	const out = join(dir, "out"), names = async (project: string) => (await readdir(join(out, project))).sort();
	expect((await exportMarkdown(config, out, undefined, false)).data).toEqual({ folder: out, sessions: 106, written: 106, unchanged: 0 });
	expect((await readdir(out)).sort()).toEqual(["a b", "shop"]);
	expect(await names("a b")).toEqual([expect.stringMatching(/^2023-11-15 etc x [0-9a-f]{8}\.md$/)]);
	const before = await names("shop");
	expect(before).toHaveLength(105);
	const file = join(out, "shop", before.find((name) => name.includes("question 7 "))!);
	expect(await Bun.file(file).text()).toContain("# question 7\n\n- Project: shop");
	expect((await stat(file)).mode & 0o777).toBe(0o600);
	await store([event(300, "s7", { kind: "reply", text: "the answer" })]);
	expect((await exportMarkdown(config, out, "shop", false)).data).toMatchObject({ sessions: 105, written: 1, unchanged: 104 });
	expect(await Bun.file(file).text()).toContain("the answer");
	expect(await names("shop")).toEqual(before);
	expect((await exportMarkdown(config, join(dir, "tagged"), undefined, false, "acme")).text).toContain("No session has the tag acme");
	await fetch(`${config.url}/x/session/tag`, { method: "POST", body: JSON.stringify({ id: "s7", add: ["acme"] }) });
	expect((await exportMarkdown(config, join(dir, "tagged"), undefined, false, "acme")).data).toMatchObject({ sessions: 1, written: 1 });
	const late = new Date(1.7e12 + 103.5 * 60_000).toISOString();
	expect((await exportMarkdown(config, join(dir, "late"), undefined, false, undefined, { since: late, until: new Date(1.7e12 + 150 * 60_000).toISOString() })).data).toMatchObject({ sessions: 2 }); // s104, and s7 that went on
	expect((await exportMarkdown(config, join(dir, "late"), undefined, false, undefined, { since: "1h" })).text).toBe("No session with work in that time was found.");
	expect((await exportMarkdown(config, out, "a", false)).text).toContain("No session is stored for project a");
	expect((await exportMarkdown(config, out, "../a/b", true)).data).toMatchObject({ written: 1 });
}, 30_000);
test("a file in the way, or an older memory, is an error", async () => {
	await Bun.write(join(dir, "file"), "x");
	await expect(exportMarkdown(config, join(dir, "file"), undefined, false)).rejects.toThrow("is a file");
	old = true;
	await expect(exportMarkdown(config, join(dir, "new"), undefined, false)).rejects.toThrow(OldMemoryError);
});
