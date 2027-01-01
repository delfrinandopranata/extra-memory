import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { repeatedPrompts } from "./history";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const asked = async (filter = {}, words: string[] = []) => (await repeatedPrompts(config, words, filter)).data.prompts.map((p) => [p.prompt, p.times, p.sessions, p.projects]);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-prompts-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const rows: [string, string, string, object?][] = [["a", "p", "Run the tests"], ["a", "p", " run  the\ntests. "], ["b", "q", "RUN THE TESTS!"], ["b", "q", "Release it?"], ["c", "q", "release it"], ["a", "p", "once"], ["d", "r", "Is C:\\tmp 100%_full"], ["d", "r", "is c:\\tmp 100%_full?"], ["a", "p", "..."], ["a", "p", "..."],
		["a", "p", "reply twice", { kind: "reply" }], ["a", "p", "reply twice", { kind: "reply" }], ["n1", "p", "same note", { client: "note" }], ["n2", "p", "same note", { client: "note" }]];
	const events = rows.map(([session_id, project, text, more], n) => ({ uuid: `u-${n}`, session_id, project, ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind: "prompt", text, machine: "m", ...more }));
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("counts the same prompt once, however it was typed, and leaves out what was asked once", async () => {
	expect(await asked()).toEqual([["RUN THE TESTS!", 3, 2, 2], ["is c:\\tmp 100%_full?", 2, 1, 1], ["release it", 2, 2, 1]]);
	expect(await asked({ project: "p" })).toEqual([[" run  the\ntests. ", 2, 1, 1]]);
	expect(await asked({}, ["IT", "release"])).toEqual([["release it", 2, 2, 1]]);
	// Each of these signs stands for itself.
	expect((await asked({}, ["100%_f"])).map(([, times]) => times)).toEqual([2]);
	expect((await asked({}, ["C:\\TMP"])).map(([, times]) => times)).toEqual([2]);
	expect([await asked({}, ["1%f"]), await asked({}, ["100__f"]), await asked({}, ["%"])].map((r) => r.length)).toEqual([0, 0, 1]);
	expect(await asked({ until: "2026-01-01T00:02:00Z" })).toEqual([[" run  the\ntests. ", 2, 1, 1]]);
});
test("says how often and where, and when there is more or nothing", async () => {
	expect((await repeatedPrompts(config, [], { limit: "1" })).text).toBe("3 times in 2 sessions of 2 projects, last on 2026-01-01\n  RUN THE TESTS!\n  event u-2\n1 of 3 prompts. Show more with --limit, up to 100.");
	expect((await repeatedPrompts(config, ["nothing"], { project: "p" })).text).toBe(`No prompt with "nothing" was given more than once in project p. Look in every project with --project '*'.`);
});
