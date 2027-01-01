/** The database behind the API: a Postgres server (DATABASE_URL), or the built-in one, which is Postgres in this process. */
import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export interface Query { (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]>; unsafe(text: string): Promise<unknown> }
export interface Db extends Query { begin<T>(run: (tx: Query) => Promise<T>): Promise<T>; close(): Promise<void>; /** Runs in this process, which reads alone. */ builtIn?: true }

/**
 * Without JIT: compiling a query takes Postgres up to half a second, longer than it saves here. And with a plan for each set of values: after a
 * few runs Postgres would keep one plan for all of them, which reads the whole table, as most filters here are only sometimes set.
 */
export const connect = (url: string): Db => new SQL(url, { connection: { jit: "off", plan_cache_mode: "force_custom_plan" } }) as unknown as Db;

const MB = 1024 * 1024;

/**
 * Keeps the write-ahead log of the built-in database small. A Postgres server has a background process for that; the built-in
 * one has none, so its log would grow with every write. A log that is too long already loses about 16 MB at each call.
 */
export async function trimLog(sql: Query): Promise<void> {
	const [log] = await sql`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), redo_lsn)::float8 AS unsaved,
		(SELECT count(*)::int FROM pg_ls_waldir()) AS files FROM pg_control_checkpoint()`;
	if (log.files > 8) await sql`SELECT pg_switch_wal()`; // uses up one of the files that were made in advance
	if (log.files > 8 || log.unsaved > 32 * MB) await sql.unsafe("CHECKPOINT");
}

/**
 * Frees the room of deleted and replaced rows for new ones, in the tables where they are many. A Postgres server does so by
 * itself; the built-in database never does, so its tables would only grow.
 */
export async function reuseSpace(sql: Query): Promise<string[]> {
	const tables = await sql`SELECT format('%I.%I', schemaname, relname) AS name FROM pg_stat_user_tables
		WHERE n_dead_tup > 1000 + 0.1 * n_live_tup OR n_mod_since_analyze > 1000 + 0.1 * n_live_tup ORDER BY 1`;
	for (const { name } of tables) await sql.unsafe(`VACUUM (ANALYZE) ${name}`);
	return tables.map((t) => t.name);
}

/** Another process has the database open. */
export class InUseError extends Error {}

/** The database is there, but Postgres can't read it. */
export class DamagedError extends Error {}

/** Two processes on one folder would destroy it, so an SQLite file beside the data holds a lock: the system releases it when the process ends, however it ends. */
export function lockFolder(dir: string): () => void {
	const lock = new Database(join(dir, "lock"), { create: true });
	try { lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE"); } catch {
		lock.close();
		throw new InUseError(`the memory in ${dir} is already in use by another process`);
	}
	return () => lock.close();
}

/** Opens the built-in database in a folder. */
export async function openBuiltIn(dir: string): Promise<Db> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const unlock = lockFolder(dir);
	try {
		const sql = await openLocked(dir), { close } = sql;
		return Object.assign(sql, { close: async () => { await close(); unlock(); } });
	} catch (error) { unlock(); throw error; }
}

/** The same, for a caller that holds the lock. */
export async function openLocked(dir: string): Promise<Db> {
	const { PGlite } = await import("@electric-sql/pglite"); // only here: a Postgres server does not need it
	const data = join(dir, "postgres"), existed = existsSync(data);
	const pg = await PGlite.create(data, { startParams: [...PGlite.defaultStartParams, "-c", "max_wal_size=64MB", "-c", "min_wal_size=32MB"] }).catch((error: Error) => {
		if (!existed) throw error;
		throw new DamagedError(`The database in ${data} can't be opened (${error.message}).\nIf the disk is not full, it is damaged. Go back to the newest backup with: extra-memory restore`);
	});
	type Runner = { query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }>; exec: (text: string) => Promise<unknown> };
	const query = (runner: Runner): Query => Object.assign(
		async (strings: TemplateStringsArray, ...values: unknown[]) =>
			(await runner.query(strings.reduce((text, part, i) => `${text}$${i}${part}`), values)).rows,
		{ unsafe: (text: string) => runner.exec(text) });
	const sql = query(pg);
	const trimming = setInterval(() => trimLog(sql).catch((error) => console.error("trimming the database log failed:", error)), 60_000);
	const reusing = setInterval(() => reuseSpace(sql).catch((error) => console.error("freeing room in the database failed:", error)), 600_000);
	for (const timer of [trimming, reusing]) timer.unref();
	return Object.assign(sql, {
		builtIn: true as const,
		begin: <T>(run: (tx: Query) => Promise<T>) => pg.transaction((tx) => run(query(tx))) as Promise<T>,
		close: async () => { clearInterval(trimming); clearInterval(reusing); await pg.close(); },
	});
}
