/** The memory API server, for hooks, the ingester, the MCP server and the command line. GET /health needs no token. */
import { SQL } from "bun";
import { createHash, timingSafeEqual } from "node:crypto";
import { handleXm, migrateXm } from "./xm";

const env = (key: string): string => {
	const value = (process.env[key] ?? "").trim();
	if (!value) throw new Error(`${key} is required`);
	return value;
};
const sha256 = (value: string) => createHash("sha256").update(value).digest();
const json = (status: number, body: unknown) => Response.json(body, { status });

const AUTHORIZATION = sha256(`Bearer ${env("XM_TOKEN")}`);
const sql = new SQL(env("DATABASE_URL"));
await migrateXm(sql);

Bun.serve({
	hostname: "0.0.0.0",
	port: Number(process.env.XM_PORT ?? 8082),
	maxRequestBodySize: 32 * 1024 * 1024,
	async fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname === "/health") return json(200, { ok: true });
		if (!timingSafeEqual(sha256(request.headers.get("Authorization") ?? ""), AUTHORIZATION)) return json(401, { error: "unauthorized" });
		try {
			return await handleXm(sql, request, pathname);
		} catch (error) {
			if (error instanceof SyntaxError) return json(400, { error: "invalid json" });
			console.error(`${pathname} failed:`, error);
			return json(503, { error: "unavailable" });
		}
	},
});
console.log("extra-memory API listening");
