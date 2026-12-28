/** The databases that the API tests run on: the built-in one always, a Postgres server when TEST_DATABASE_URL is set. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, openBuiltIn, type Db } from "../server/db";

export const url = process.env.TEST_DATABASE_URL;
if (url && !new URL(url).pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL must name a database ending in _test");

async function builtIn(): Promise<Db> {
	const dir = await mkdtemp(join(tmpdir(), "xm-db-"));
	const db = await openBuiltIn(dir);
	return Object.assign(db, { close: ((close) => async () => { await close(); await rm(dir, { recursive: true }); })(db.close) });
}
export const databases: [string, () => Promise<Db>][] = [["built-in database", builtIn], ...(url ? [["Postgres", async () => connect(url)] as [string, () => Promise<Db>]] : [])];

export async function freePort(): Promise<number> {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
	const { port } = server;
	await server.stop(true);
	return port!;
}
