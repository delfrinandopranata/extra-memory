import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, trimLog } from "./db";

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
