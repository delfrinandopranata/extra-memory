import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { dailyBackup } from "../server/transfer";
import { handleXm, migrateXm } from "../server/xm";
import { tag } from "./tag";
import { undelete } from "./undelete";

let dir: string, sql: Db, backups: string;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const add = (id: string, project: string, text: string, at: string) => fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [{ uuid: `${id}-${at}`, session_id: id, project, ts: `2026-01-${at}T10:00:00Z`, kind: "prompt", text, machine: "m" }] }) }).then((r) => r.json()) as Promise<{ inserted: number }>;
const drop = (id: string) => fetch(`${config.url}/x/session?id=${id}`, { method: "DELETE" });
const session = async (id: string) => (await fetch(`${config.url}/x/session?id=${id}`)).json() as any;
const run = (ids: string[], only: Parameters<typeof undelete>[2] = {}) => undelete(config, ids, only, [backups]);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-undelete-"));
	backups = join(dir, "backups");
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await add("one-session", "shop", "fix the cart", "02");
	await add("two-session", "blog", "write a post", "03");
	await tag(config, "one-session", ["acme"], false);
	await dailyBackup(sql, backups, Date.parse("2026-02-01T00:00:00Z"));
	await add("one-session", "shop", "and the basket", "04");
	await dailyBackup(sql, backups, Date.parse("2026-02-02T12:00:00Z"));
	await add("new-session", "shop", "after the backups", "05");
}, 60_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("lists what can come back, and brings a session back from the newest backup with it", async () => {
	expect((await run([])).text).toBe("No session was deleted.");
	await drop("one-session");
	await drop("new-session");
	const { data, text } = await run([]);
	expect(data.sessions).toMatchObject([{ session_id: "one-session", project: "shop", events: 3, first_prompt: "fix the cart", file: expect.stringContaining("20260202T120000Z") }]);
	expect(text).toContain("shop  3 events\n  fix the cart\n  session one-session\nBring one back with");
	expect((await add("one-session", "shop", "fix the cart", "02")).inserted).toBe(0);
	expect((await run(["one"], { dryRun: true })).text).toStartWith("Would bring back:\n");
	expect((await session("one-session")).error).toBeDefined();
	expect(await run(["one"])).toMatchObject({ data: { restored: 3 }, text: expect.stringContaining("Brought back 1 session (3 of 3 events)") });
	expect(await session("one-session")).toMatchObject({ total: 3, session: { project: "shop", tags: ["acme"] } });
	expect((await add("one-session", "shop", "goes on", "06")).inserted).toBe(1);
	await expect(run(["one"])).rejects.toThrow("No deleted session has the id one");
	await expect(run(["new-session"])).rejects.toThrow("No backup on this machine holds new-session");
});
test("brings a whole project back, and passes over a file that cannot be read", async () => {
	await drop("one-session");
	await drop("two-session");
	await writeFile(join(backups, "extra-memory-20260203T000000Z.jsonl.gz"), "broken");
	const { data, text } = await run([], { project: "blog" });
	expect(data).toMatchObject({ restored: 1, sessions: [{ session_id: "two-session" }] });
	expect(text).toContain("Could not read ");
	expect((await session("two-session")).total).toBe(1);
	expect((await session("one-session")).error).toBeDefined();
	await expect(run([], { project: "none" })).rejects.toThrow("holds a deleted session of project none");
	await expect(run(["a"], { project: "blog" })).rejects.toThrow("not both");
});
test("looks in a named file, and says when there is none", async () => {
	const [oldest] = (await readdir(backups)).sort(), file = join(dir, "other.gz"), empty = join(dir, "empty");
	await rename(join(backups, oldest!), file);
	await mkdir(empty);
	await expect(undelete(config, ["one"], {}, [empty])).rejects.toThrow("no backup of the memory");
	await expect(run(["one"], { from: join(dir, "missing") })).rejects.toThrow("There is no file");
	expect((await undelete(config, ["one"], { from: file }, [empty])).data.restored).toBe(2);
	for (const sessions of [undefined, [], [1]]) expect((await fetch(`${config.url}/x/undelete`, { method: "POST", body: JSON.stringify({ sessions }) })).status).toBe(400);
});
