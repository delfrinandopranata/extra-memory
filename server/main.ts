/**
 * The memory API server, for hooks, the ingester, the MCP server and the command line. GET /health needs no token.
 *   In Docker:  DATABASE_URL and XM_TOKEN are set, and the port is published on 127.0.0.1 only.
 *   Without it: `extra-memory serve` uses the built-in database, and the address and token of client.json.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { connect, openBuiltIn, type Db } from "./db";
import { dailyBackup } from "./transfer";
import { handleXm, migrateXm, removeExpired } from "./xm";

const sha256 = (value: string) => createHash("sha256").update(value).digest();
const json = (status: number, body: unknown) => Response.json(body, { status });

export function listen(sql: Db, token: string, hostname: string, port: number) {
	const authorization = sha256(`Bearer ${token}`);
	return Bun.serve({
		hostname, port,
		maxRequestBodySize: 32 * 1024 * 1024,
		async fetch(request, server) {
			const { pathname } = new URL(request.url);
			if (pathname === "/health") return json(200, { ok: true });
			if (!timingSafeEqual(sha256(request.headers.get("Authorization") ?? ""), authorization)) return json(401, { error: "unauthorized" });
			// Bun hangs up after 10 seconds without a byte. Renaming, compacting or a first read of a large memory takes longer, and the client has a limit of its own.
			server.timeout(request, 0);
			try {
				return await handleXm(sql, request, pathname);
			} catch (error) {
				if (error instanceof SyntaxError) return json(400, { error: "invalid json" });
				console.error(`${pathname} failed:`, error);
				return json(503, { error: "unavailable" });
			}
		},
	});
}

const HOUR = 3_600_000;
const expire = (sql: Db) => removeExpired(sql).then((d) => { if (d?.sessions) console.log(`deleted ${d.sessions} sessions without work since ${d.before}`); }, (error) => console.error("deleting old sessions failed:", error));

/** Runs until it is stopped. */
export async function serveBuiltIn({ dir, backups, keep, passwordFile, token, port, started }: { dir: string; backups: string; keep: number; passwordFile?: string; token: string; port: number; started?: () => Promise<void> }): Promise<void> {
	const sql = await openBuiltIn(dir);
	await migrateXm(sql);
	const server = listen(sql, token, "127.0.0.1", port);
	console.log(`extra-memory listens on http://127.0.0.1:${port}, with its data in ${dir}`);
	await started?.();
	const backup = () => dailyBackup(sql, backups, Date.now(), keep, passwordFile).then((file) => file && console.log(`backup: ${file}`), (error) => console.error("backup failed:", error));
	const hourly = async () => { await backup(); await expire(sql); };
	let running = hourly();
	const timer = setInterval(() => { running = hourly(); }, HOUR);
	const { promise, resolve } = Promise.withResolvers<void>();
	for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
	await promise;
	clearInterval(timer);
	await server.stop();
	await running;
	await sql.close();
}

if (import.meta.main) {
	const env = (key: string): string => {
		const value = (process.env[key] ?? "").trim();
		if (!value) throw new Error(`${key} is required`);
		return value;
	};
	const sql = connect(env("DATABASE_URL"));
	await migrateXm(sql);
	listen(sql, env("XM_TOKEN"), "0.0.0.0", Number(process.env.XM_PORT ?? 8082));
	console.log("extra-memory API listening");
	await expire(sql);
	setInterval(() => expire(sql), HOUR);
}
