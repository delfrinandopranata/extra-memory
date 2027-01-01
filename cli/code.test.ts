import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { codeGiven } from "./history";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const given = async (filter = {}, words: string[] = []) => (await codeGiven(config, words, filter, false)).data.blocks.map((b) => [b.language, b.code, b.times]);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-code-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const rows = [["a", "p", "reply", "```ts\nretry(3)\n```"], ["a", "p", "reply", "```bash\n  ls\n\npwd\n```\n```typescript\nretry(3)\n```"], ["b", "q", "reply", "```py\nretry = 3\n```"], ["b", "q", "prompt", "```py\nmine\n```"], ["b", "q", "tool", "```py\ntool\n```"], ["b", "q", "reply", "no code"]];
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: rows.map(([session_id, project, kind, text], n) => ({ uuid: `u-${n}`, session_id, project, ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind, tool: kind === "tool" ? "Write" : null, text, machine: "m" })) }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("lists the code of replies, each once, by words and language", async () => {
	expect(await given()).toEqual([["python", "retry = 3", 1], ["bash", "  ls\n\npwd", 1], ["typescript", "retry(3)", 2]]);
	expect(await given({ sort: "often", limit: "1" })).toEqual([["typescript", "retry(3)", 2]]);
	expect(await given({ language: "TS" })).toEqual([["typescript", "retry(3)", 2]]);
	expect(await given({ project: "p" }, ["RETRY"])).toHaveLength(1);
});
test("prints the code to read or, with --raw, only the code of the first match", async () => {
	expect((await codeGiven(config, ["ls"], { project: "p" }, false)).text).toBe("2026-01-01 00:01  p  bash\n  event u-1\n\n      ls\n\n    pwd");
	expect((await codeGiven(config, [], { limit: "1" }, false)).text).toEndWith("1 of 3 blocks. Show more with --limit, up to 100.");
	expect((await codeGiven(config, ["ls"], { limit: "1" }, true)).text).toBe("  ls\n\npwd");
	expect((await codeGiven(config, ["none"], { project: "p", language: "go" }, false)).text).toBe(`No go code with "none" is stored in project p. Look in every project with --project '*'.`);
	await expect(codeGiven(config, ["none"], {}, true)).rejects.toThrow("No code with");
});
