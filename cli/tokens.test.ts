import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { short, tokens } from "./tokens";

test("shows the tokens per model, day and project", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-tokens-")), sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	const post = (path: string, body: unknown) => fetch(`${config.url}${path}`, { method: "POST", body: JSON.stringify(body) });
	try {
		const filter = { since: "2026-04-01" };
		expect((await tokens(config, filter, false)).text).toContain("no tokens are stored");
		await post("/x/ingest", { events: [{ uuid: "a", session_id: "a", project: "shop", ts: "2026-05-01T12:00:00Z", kind: "prompt", text: "hi", machine: "m", client: "codex" }] });
		await post("/x/tokens", { counts: [{ uuid: "1", session_id: "a", ts: "2026-05-01T12:00:00Z", model: "gpt-x", input: 1234, output: 56, cache_read: 7_890_000, cache_write: 0 }] });
		const { text } = await tokens(config, filter, false);
		expect(text).toStartWith("Since 2026-04-01 00:00 UTC: 1 session\n\n   new input      output  from cache    to cache  all\n        1.2k          56        7.9M           0  together\n");
		for (const name of ["model\n", "gpt-x\n", "day\n", "2026-05-01\n", "project\n", "shop\n", "AI tool\n", "codex"]) expect(text).toContain(`  ${name}`);
		expect(text).not.toContain("machine"); // there is only one
		expect((await tokens(config, filter, true)).text).toBe("day,input,output,cache_read,cache_write\n2026-05-01,1234,56,7890000,0");
	} finally { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); }
}, 30_000);
test("an older memory says so", async () => {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ error: "not found" }, { status: 404 }) });
	try { expect(tokens({ url: `http://127.0.0.1:${server.port}`, token: "t" }, {}, false)).rejects.toThrow(expect.objectContaining({ name: "Error" })); } finally { await server.stop(); }
});
test("numbers are short", () => { expect([0, 999, 1000, 1234, 99_949, 99_951, 999_700, 1_250_000, 250_000_000, 3_100_000_000].map(short)).toEqual(["0", "999", "1.0k", "1.2k", "99.9k", "100k", "1.0M", "1.3M", "250M", "3.1B"]); });
