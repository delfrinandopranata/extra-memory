import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, openBuiltIn, reuseSpace, trimLog } from "./db";

test("the log of the built-in database shrinks again after many writes, and the data stays", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-log-"));
	const files = async () => (await readdir(join(dir, "postgres", "pg_wal"))).filter((name) => /^[0-9A-F]{24}$/.test(name)).length;
	let db = await openBuiltIn(dir);
	try {
		await db.unsafe("CREATE TABLE t (b text); INSERT INTO t SELECT repeat(md5(g::text), 20) FROM generate_series(1, 200000) g");
		const before = await files();
		expect(before).toBeGreaterThan(8);
		for (let i = 0; i < before; i++) await trimLog(db);
		expect(await files()).toBeLessThanOrEqual(8);
		await db.close();
		db = await openBuiltIn(dir);
		expect(await db`SELECT count(*)::int AS n FROM t`).toEqual([{ n: 200000 }]);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
}, 60_000);

test("new rows of the built-in database take the room of deleted ones", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-room-")), db = await openBuiltIn(dir);
	const fill = () => db.unsafe("INSERT INTO t SELECT repeat(md5(g::text), 20) FROM generate_series(1, 20000) g");
	const size = async (): Promise<number> => (await db`SELECT pg_relation_size('t')::float8 AS bytes`)[0].bytes;
	try {
		await db.unsafe("CREATE TABLE t (b text)");
		await fill();
		const full = await size();
		await db.unsafe("DELETE FROM t");
		for (let i = 0; i < 50 && !(await reuseSpace(db)).includes("public.t"); i++) await Bun.sleep(100); // Postgres counts the rows a moment later
		await fill();
		expect(await size()).toBeLessThan(full * 1.1);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
}, 60_000);

test.skipIf(!process.env.TEST_DATABASE_URL)("a Postgres server plans each query for its values, and compiles none", async () => {
	const db = connect(process.env.TEST_DATABASE_URL!);
	try {
		const [settings] = await db`SELECT current_setting('jit') AS jit, current_setting('plan_cache_mode') AS plan`;
		expect(settings).toEqual({ jit: "off", plan: "force_custom_plan" });
	} finally { await db.close(); }
});
