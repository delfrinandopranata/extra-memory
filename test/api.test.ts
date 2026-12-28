/**
 * Memory API tests that do not need an empty database. See databases.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { databases } from "./databases";

describe.each(databases)("memory API on %s", (_name, open) => {
	let sql: Db;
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
		sql = await open();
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

	test("search finds the newest of many matches, and a single old one behind thousands of newer events", async () => {
		const mine = `${project}-many`, start = Date.parse("2026-02-01T00:00:00Z"), total = 5200;
		const all = Array.from({ length: total }, (_, n) => event(10_000 + n, { project: mine, session_id: `many-${run}`, ts: new Date(start + n * 1000).toISOString(), text: n === 0 ? "everywhere needle" : `everywhere ${n}` }));
		for (let i = 0; i < total; i += 1000) await call("/x/ingest", { events: all.slice(i, i + 1000) });
		const found = async (query: string, more = {}) => (await call("/x/search", { query, project: mine, ...more })).body.results.map((r: any) => r.text);
		expect(await found("everywhere", { limit: 3 })).toEqual(["everywhere 5199", "everywhere 5198", "everywhere 5197"]);
		expect(await found("needle")).toEqual(["everywhere needle"]);
		expect(await found("needle OR everywhere", { limit: 2, until: "2026-02-01T00:00:02Z" })).toEqual(["everywhere 1", "everywhere needle"]);
		expect(await found("needle", { sort: "relevance" })).toEqual(["everywhere needle"]);
		expect(await found("needle", { kind: "reply" })).toEqual([]);
	}, 30_000);

	test("one AI tool's work can be searched, listed and counted, whatever the case of its name", async () => {
		const mine = `${project}-tools`, of = (n: number, client: string | null) => event(n, { project: mine, session_id: `${client}-${run}`, client, text: "same words", ts: new Date().toISOString() });
		await call("/x/ingest", { events: [of(91, "codex"), of(92, "Cursor"), of(93, null)] });
		const found = async (client?: string) => (await call("/x/search", { query: "same", project: mine, client })).body.results.map((r: any) => r.client).sort();
		expect(await found()).toHaveLength(3);
		expect(await found("cursor")).toEqual(["Cursor"]);
		expect((await call(`/x/sessions?project=${mine}&client=CODEX`)).body.sessions).toMatchObject([{ client: "codex" }]);
		expect((await call(`/x/stats?project=${mine}`)).body.clients).toEqual([{ client: "codex", sessions: 1, events: 1 }, { client: "cursor", sessions: 1, events: 1 }]);
	});

	test("recap gives one entry per day and session, with days of the given time zone", async () => {
		const mine = `${project}-recap`, at = (n: number, ts: string, over = {}) => event(n, { project: mine, session_id: `recap-${run}`, ts, ...over });
		await call("/x/ingest", { events: [at(201, "2026-03-01T10:00:00Z", { text: "one" }), at(202, "2026-03-01T16:00:00Z", { kind: "reply", text: "early" }),
			at(203, "2026-03-01T18:00:00Z", { text: "two" }), at(204, "2026-03-01T18:05:00Z", { kind: "reply", text: "late" })] });
		const recap = async (query: string) => (await call(`/x/recap?project=${mine}&since=2026-03-01&${query}`));
		expect((await recap("")).body).toMatchObject({ truncated: false, entries: [{ day: "2026-03-01", events: 4, prompts: 2, first_prompt: "one", last_reply: "late" }] });
		// Midnight in Jakarta is 17:00 UTC.
		expect((await recap("timezone=Asia/Jakarta")).body.entries).toMatchObject([{ day: "2026-03-02", prompts: 1, first_prompt: "two", last_reply: "late" },
			{ day: "2026-03-01", prompts: 1, first_prompt: "one", last_reply: "early" }]);
		expect((await recap("until=2026-03-01T17:00:00Z")).body.entries).toMatchObject([{ events: 2, last_reply: "early" }]);
		for (const wrong of ["%2B08", "Mars/Base"]) expect((await recap(`timezone=${wrong}`)).status).toBe(400);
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
