/**
 * Memory API tests against a real Postgres. Set TEST_DATABASE_URL to an empty, disposable database:
 *   TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/xm_test bun test
 * Without it these tests are skipped.
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { handleXm, migrateXm } from "../server/xm";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("memory API", () => {
	let sql: SQL;
	const run = crypto.randomUUID().slice(0, 8); // own project per run, so a reused database cannot disturb a test
	const project = `test-${run}`;

	const call = async (path: string, body?: unknown) => {
		const request = new Request(`http://test${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
		const res = await handleXm(sql, request, new URL(request.url).pathname);
		return { status: res.status, body: await res.json() as any };
	};
	const event = (n: number, over: Record<string, unknown> = {}) => ({
		uuid: `${run}-${n}`, session_id: `s-${run}`, ts: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
		kind: "prompt", text: `event number${n}`, project, cwd: null, machine: "mac", ...over,
	});

	beforeAll(async () => {
		sql = new SQL(url!);
		await migrateXm(sql);
	});
	afterAll(async () => { await sql?.close(); });

	test("ingest is idempotent and folds the session", async () => {
		const events = [event(1, { text: "first prompt" }), event(2, { kind: "reply", text: "the reply" }), event(3, { kind: "tool", tool: "Bash", text: "ls" })];
		expect((await call("/x/ingest", { events })).body).toEqual({ inserted: 3 });
		expect((await call("/x/ingest", { events })).body).toEqual({ inserted: 0 });
		const { body } = await call(`/x/session?id=s-${run}`);
		expect(body.session).toMatchObject({ events: 3, first_prompt: "first prompt", last_reply: "the reply" });
	});

	test("search finds words, filters by kind and stays inside the project", async () => {
		expect((await call("/x/search", { query: "prompt", project })).body.results).toHaveLength(1);
		expect((await call("/x/search", { query: "prompt", project, kind: "tool" })).body.results).toHaveLength(0);
		expect((await call("/x/search", { query: "prompt", project: `${project}-other` })).body.results).toHaveLength(0);
	});

	test("work_state: latest value wins, null clears, closing the last item closes the list", async () => {
		const write = (fields: Record<string, unknown>) => call("/x/work-state", { project, list: "todo", fields });
		await write({ task: "a", status: "todo" });
		await write({ note: "x" });
		expect((await write({ note: null })).body.lists[0]).toMatchObject({ list: "todo", state: {}, items: [{ task: "a" }] });
		expect((await write({ task: "a", status: "done" })).body.lists).toEqual([]);
		expect((await call(`/x/work-state?project=${project}&include_closed=true`)).body.lists).toHaveLength(1);
	});
});
