import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { best, brief, MAX_BRIEF } from "./brief";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const session = (id: string, day: number, texts: string[], project = "shop") => texts.map((text, n) => ({ uuid: `${id}:${n}`, session_id: id, project, ts: new Date(Date.UTC(2026, 0, day, 0, n)).toISOString(), kind: n % 2 === 0 ? "prompt" : "reply", text, machine: "m", client: "codex" }));

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-brief-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [
		...session("new-1", 5, ["fix the tunnel", "# Done\n\ntunnel works", "thanks", "last words"]), ...session("old-1", 2, ["why is it slow", "the tunnel is slow"]),
		...session("else-1", 3, ["paint it blue", "blue"]), ...session("far-1", 4, ["tunnel elsewhere", "yes"], "blog"),
		...Array.from({ length: 20 }, (_, n) => session(`long-${n}`, 6, [`lengthy ${"x ".repeat(900)}`, `lengthy ${"y ".repeat(2000)}`])).flat(),
	] }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("collects the sessions about a subject, the oldest first, as quotes", async () => {
	const { data, text } = await brief(config, ["tunnel"], { project: "shop" }, 5);
	expect(data.sessions.map((s) => s.session_id)).toEqual(["old-1", "new-1"]);
	expect(text).toStartWith("# My past work about tunnel\n\nParts of 2 earlier AI sessions, the oldest first.");
	expect(text).toEndWith("## fix the tunnel\n\n2026-01-05, project shop, codex\n\nI asked:\n\n> fix the tunnel\n\nThe AI answered:\n\n> # Done\n>\n> tunnel works\n\nThe AI answered:\n\n> last words");
	expect((await brief(config, ["tunnel"], {}, 1)).data.sessions).toHaveLength(1);
	expect((await brief(config, ["tunnel", "missingword"], { project: "shop" }, 5)).data.query).toBe("tunnel");
	await expect(brief(config, ["nothing"], { project: "shop" }, 5)).rejects.toThrow("--project '*'");
});
test("stays short enough for one message", async () => {
	const { data } = await brief(config, ["lengthy"], {}, 20);
	expect(data.characters).toBeLessThan(MAX_BRIEF + 500);
	expect(data.left_out).toBe(20 - data.sessions.length);
	expect(data.sessions.length).toBeGreaterThan(3);
});
test("a session with more and better matches comes first", () => {
	const hit = (session_id: string, n: number) => ({ uuid: `${session_id}${n}`, session_id, ts: "", kind: "reply" });
	expect(best([[hit("a", 1), hit("b", 1)], [hit("b", 2), hit("b", 3), hit("b", 4), hit("c", 1)]], 2).map((h) => [h[0]!.session_id, h.length])).toEqual([["b", 3], ["a", 1]]);
});
