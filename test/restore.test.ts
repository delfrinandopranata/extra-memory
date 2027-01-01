import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openBuiltIn } from "../server/db";
import { listen } from "../server/main";
import { writeExport } from "../server/transfer";
import { migrateXm } from "../server/xm";

const root = resolve(import.meta.dir, "..");
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
let home: string, state: string, env: Record<string, string>;

const run = async (...args: string[]) => {
	const proc = Bun.spawn([process.execPath, "cli/main.ts", ...args], { cwd: root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
};
const events = async () => {
	const db = await openBuiltIn(join(state, "db"));
	try { return (await db`SELECT uuid FROM xm.events ORDER BY uuid`).map((row) => row.uuid); } finally { await db.close(); }
};

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "xm-restore-"));
	state = join(home, ".extra-memory");
	env = { PATH: process.env.PATH!, HOME: home };
	const db = await openBuiltIn(join(state, "db"));
	await migrateXm(db, () => {});
	await db.close();
	await mkdir(join(state, "backups"));
	const event = { uuid: "kept", session_id: "s", ts: ago(3), kind: "prompt", tool: null, text: "in the backup", project: "p", cwd: null, machine: "m", account: null, client: null };
	await writeExport(join(state, "backups", "extra-memory-20260101.jsonl.gz"), async (part) => ({ rows: part === "events" ? [event] : [], next: null }));
	// A session after the backup, whose file counts as sent already.
	const file = join(home, ".claude", "projects", "p", "later.jsonl");
	await Bun.write(file, `${JSON.stringify({ type: "user", uuid: "later", sessionId: "s2", timestamp: ago(0), cwd: "/home/u/proj/x", message: { content: "after the backup" } })}\n`);
	await Bun.write(join(state, "ingest-state.json"), JSON.stringify({ [file]: { offset: Bun.file(file).size, size: Bun.file(file).size } }));
}, 30_000);
afterAll(() => rm(home, { recursive: true, force: true }));

test("a database that opens is not replaced", async () => {
	expect(await run("restore")).toMatchObject({ code: 1, err: expect.stringContaining("nothing was changed") });
	expect(await events()).toEqual([]);
}, 30_000);

test("a damaged database is moved aside, and the backup and newer sessions take its place", async () => {
	const control = join(state, "db", "postgres", "global", "pg_control");
	await truncate(control, 100);
	await expect(openBuiltIn(join(state, "db"))).rejects.toThrow("extra-memory restore");

	await Bun.write(join(state, "client.json"), JSON.stringify({ url: "http://127.0.0.1:9", token: "t" }));
	expect((await run("serve")).code).toBe(1);
	expect(await run("doctor")).toMatchObject({ code: 1, err: expect.stringMatching(/does not run[^]*damaged[^]*extra-memory restore/) });

	await Bun.write(join(home, "wrong.gz"), "not a backup");
	expect((await run("restore", join(home, "wrong.gz"))).code).toBe(1);
	expect(await run("restore", "--dry-run")).toMatchObject({ code: 0, out: expect.stringContaining("would restore") });
	expect(Bun.file(control).size).toBe(100);

	const { code, out } = await run("restore", "--json");
	expect(code).toBe(0);
	const result = JSON.parse(out);
	expect(result).toMatchObject({ ok: true, events: 2 });
	expect(existsSync(result.moved_to)).toBe(true);
	expect(await events()).toEqual(["kept", "later"]);
	expect((await run("doctor")).err).not.toContain("damaged");
	expect((await readdir(join(state, "db"))).filter((name) => name.startsWith("postgres"))).toHaveLength(2);
}, 60_000);

test("another machine sends its newer sessions again after the restore, once", async () => {
	const box = join(home, "box"), file = join(box, ".claude", "projects", "p", "box.jsonl"), sent = join(box, ".extra-memory", "ingest-state.json");
	await Bun.write(file, `${JSON.stringify({ type: "user", uuid: "box", sessionId: "s3", timestamp: ago(1), cwd: "/home/u/proj/x", message: { content: "from the box" } })}\n`);
	const { size } = Bun.file(file);
	await Bun.write(sent, JSON.stringify({ [file]: { offset: size, size } }));
	await Bun.write(join(box, ".extra-memory", "recent.ok"), String(Date.now()));

	const db = await openBuiltIn(join(state, "db"));
	const server = listen(db, "t", "127.0.0.1", 0);
	try {
		const pass = async () => {
			await rm(join(box, ".extra-memory", "recent.stamp"), { force: true });
			const proc = Bun.spawn([process.execPath, "client/ingest.ts", "--recent"], { cwd: root, stdout: "pipe", stderr: "pipe",
				env: { PATH: process.env.PATH!, HOME: box, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" } });
			return await new Response(proc.stdout).text();
		};
		expect(await pass()).toContain("ingested 1 events");
		expect((await db`SELECT text FROM xm.events WHERE uuid = 'box'`)).toEqual([{ text: "from the box" }]);
		expect(await pass()).toContain("ingested 0 events");
	} finally {
		await server.stop(true);
		await db.close();
	}
}, 30_000);
