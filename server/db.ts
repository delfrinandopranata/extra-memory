/** The database behind the API: a Postgres server (DATABASE_URL), or the built-in one, which is Postgres in this process. */
import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export interface Query { (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]>; unsafe(text: string): Promise<unknown> }
export interface Db extends Query { begin<T>(run: (tx: Query) => Promise<T>): Promise<T>; close(): Promise<void> }

export const connect = (url: string): Db => new SQL(url) as unknown as Db;

/**
 * Opens the built-in database in a folder. Two processes on one folder would destroy it, so an SQLite file beside the
 * data holds a lock: the system releases it when the process ends, however it ends.
 */
export async function openBuiltIn(dir: string): Promise<Db> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const lock = new Database(join(dir, "lock"), { create: true });
	try { lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE"); } catch {
		lock.close();
		throw new Error(`the memory in ${dir} is already in use by another process`);
	}
	const { PGlite } = await import("@electric-sql/pglite"); // only here: a Postgres server does not need it
	const pg = await PGlite.create(join(dir, "postgres"));
	type Runner = { query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }>; exec: (text: string) => Promise<unknown> };
	const query = (runner: Runner): Query => Object.assign(
		async (strings: TemplateStringsArray, ...values: unknown[]) =>
			(await runner.query(strings.reduce((text, part, i) => `${text}$${i}${part}`), values)).rows,
		{ unsafe: (text: string) => runner.exec(text) });
	return Object.assign(query(pg), {
		begin: <T>(run: (tx: Query) => Promise<T>) => pg.transaction((tx) => run(query(tx))) as Promise<T>,
		close: async () => { await pg.close(); lock.close(); },
	});
}
