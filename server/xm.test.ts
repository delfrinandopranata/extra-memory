/**
 * Memory API tests, on the built-in database and, when TEST_DATABASE_URL is set, on a Postgres server. They drop and
 * recreate the xm schema, so the name of that database must end in _test:
 *   TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/xm_test bun test server/xm.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { databases } from "../test/databases";
import type { Db } from "./db";
import { handleXm, migrateXm, parseTime, snippet, toWebQuery, requiredWords, unspacedQuery, widened } from "./xm";

describe("toWebQuery", () => {
	test("turns paths and file:line into phrases, also when quoted or excluded", () => {
		expect(toWebQuery("client/ingest.ts")).toBe('"client ingest.ts"');
		expect(toWebQuery("fix xm.ts:42 -/tmp/x")).toBe('fix "xm.ts 42" -"tmp x"');
		expect(toWebQuery('-"a/b c" OR tunnel')).toBe('-"a b c" OR tunnel');
	});
	test("leaves ordinary queries alone", () => {
		expect(toWebQuery('"two words" OR other -not note:')).toBe('"two words" OR other -not note:');
	});
	test("marks beginnings of words, but no other star", () => {
		expect(toWebQuery("deploy* -src/xm*")).toBe('deployxqstarqx -"src xmxqstarqx"');
		expect(toWebQuery('"deploy*" * a* **/*.ts select *')).not.toContain("xqstarqx");
	});
	test("widened makes beginnings of plain words only", () => {
		expect(widened('deploy "two words" OR -no src/a.ts x 数据库 done* c++')).toBe('deploy* "two words" OR -no src/a.ts* x 数据库 done* c++');
		expect(widened('"quoted" -x done*')).toBeNull();
	});
	test("only a search for a few words that must all match has words to leave out", () => {
		expect(requiredWords('cart "two words" -no src/a.ts cart -')).toEqual({ words: ["cart", '"two words"', "src/a.ts"], without: ["-no"] });
		for (const query of ["cart", "cart cart", "a OR b", "cart -x", "1 2 3 4 5 6 7 8 9"]) expect(requiredWords(query)).toBeNull();
	});
	test("a query of only separators becomes empty", () => expect(toWebQuery("/ //")).toBe(""));
});

test("unspacedQuery takes words without spaces out of the index query, per alternative", () => {
	expect(unspacedQuery("tunnel OR \"a b\" -c")).toBeNull();
	expect(unspacedQuery("터널 시간")).toBeNull(); // Korean has spaces
	expect(unspacedQuery('連接 src/a.ts -"資料 庫" OR WiFi設定 OR')).toEqual([{ web: '"src a.ts"', has: ["連接"], not: ["資料 庫"] }, { web: "", has: ["wifi設定"], not: [] }]);
});

describe("parseTime", () => {
	const now = Date.parse("2026-12-28T12:00:00Z");
	test("accepts relative and ISO times", () => {
		expect(parseTime("7d", "since", now)).toBe("2026-12-21T12:00:00.000Z");
		expect(parseTime("90m", "since", now)).toBe("2026-12-28T10:30:00.000Z");
		expect(parseTime("2026-12-01", "since")).toBe("2026-12-01T00:00:00.000Z");
		expect(parseTime("2026-12-01T09:00", "since")).toBe("2026-12-01T09:00:00.000Z");
		expect(parseTime("2026-12-01T09:00:00+08:00", "since")).toBe("2026-12-01T01:00:00.000Z");
		expect(parseTime(undefined, "since")).toBeNull();
	});
	test("rejects anything else, including days that do not exist", () => {
		for (const bad of ["yesterday", "7", "2026-13-01", "2026-02-30", "2026-02-30T09:00", 7]) {
			expect(() => parseTime(bad, "since")).toThrow("since must be");
		}
	});
});

describe("snippet", () => {
	test("keeps the start when it holds every word", () => {
		expect(snippet(`tunnel ${"x".repeat(1000)} tunnel`, "tunnel").startsWith("tunnel x")).toBe(true);
	});
	test("moves to the window with most words", () => {
		const text = `tunnel ${"x ".repeat(500)}the TUNNEL dropped on client/ingest.ts ${"y ".repeat(500)}`;
		const out = snippet(text, "tunnel dropped ingest.ts -other");
		expect(out).toContain("TUNNEL dropped on client/ingest.ts");
		expect(out.length).toBeLessThanOrEqual(401);
	});
	test("never returns half an emoji", () => {
		for (let pad = 0; pad < 4; pad++) {
			const text = `${"a".repeat(pad)}${"😀".repeat(400)}needle${"😀".repeat(400)}`;
			expect(snippet(text, "needle").isWellFormed()).toBe(true);
			expect(snippet(text, "absent").isWellFormed()).toBe(true);
		}
	});
});

describe.each(databases)("memory API on %s", (_name, open) => {
	let sql: Db;
	const call = async (path: string, body?: unknown) => {
		const request = new Request(`http://x${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
		const response = await handleXm(sql, request, new URL(request.url).pathname);
		return { status: response.status, body: await response.json() as any };
	};
	const event = (uuid: string, session_id: string, ts: string, text: string, extra: Record<string, unknown> = {}) =>
		({ uuid, session_id, ts, text, kind: "prompt", tool: null, project: "p", cwd: "/home/u/p", machine: "mac", ...extra });
	const search = async (body: Record<string, unknown>) =>
		(await call("/x/search", body)).body.results.map((r: { uuid: string }) => r.uuid);

	beforeAll(async () => {
		sql = await open();
		await sql.unsafe("DROP SCHEMA IF EXISTS xm CASCADE");
		// The schema as 1.0.0 created it, with one row: migrateXm must upgrade it and keep the row.
		await sql.unsafe(`CREATE SCHEMA xm; CREATE TABLE xm.events (uuid TEXT PRIMARY KEY, session_id TEXT NOT NULL,
			ts TIMESTAMPTZ NOT NULL, kind TEXT NOT NULL, tool TEXT, text TEXT NOT NULL, project TEXT NOT NULL, cwd TEXT,
			machine TEXT NOT NULL, fts TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', coalesce(tool, '') || ' ' || left(text, 100000))) STORED);
			CREATE INDEX events_fts ON xm.events USING GIN (fts);
			INSERT INTO xm.events VALUES ('old', 'legacy', '2026-01-01T00:00:00Z', 'tool', 'Read', '{"file_path":"/home/u/p/src/legacy.ts"}', 'p', null, 'mac')`);
		await migrateXm(sql);
		const { status } = await call("/x/ingest", { events: [
			event("a:0", "s1", "2026-12-01T10:00:00Z", "why does the tunnel drop"),
			event("a:1", "s1", "2026-12-01T10:01:00Z", '{"file_path":"/Users/d/p/client/ingest.ts"}', { kind: "tool", tool: "Edit" }),
			event("a:2", "s1", "2026-12-01T10:02:00Z", "fixed in xm.ts:42", { kind: "reply" }),
			event("b:0", "s2", "2026-12-10T10:00:00Z", "tunnel tunnel tunnel", { machine: "box" }),
			event("c:0", "s3", "2026-12-11T10:00:00Z", `tunnel ${"filler ".repeat(200)}`, { project: "q" }),
			...Array.from({ length: 12 }, (_, i) => event(`d:${i}`, "s4", "2026-12-12T10:00:00Z", `block${i}`, { kind: "reply" })),
		] });
		expect(status).toBe(200);
	});
	afterAll(async () => { await sql?.close(); });

	test("migration keeps old rows, makes them searchable by path part, and runs once", async () => {
		expect(await search({ query: "legacy.ts" })).toEqual(["old"]);
		const node = async () => (await sql`SELECT pg_relation_filenode('xm.events') AS n`)[0].n;
		const before = await node();
		await migrateXm(sql);
		expect(await node()).toBe(before);
	});
	test("search matches any part of a path", async () => {
		expect(await search({ query: "ingest.ts" })).toEqual(["a:1"]);
		expect(await search({ query: "client/ingest.ts" })).toEqual(["a:1"]);
		expect(await search({ query: "/Users/d/p/client/ingest.ts" })).toEqual(["a:1"]);
		expect(await search({ query: "xm.ts:42" })).toEqual(["a:2"]);
		expect(await search({ query: "xm.ts" })).toEqual(["a:2"]);
		expect(await search({ query: "file_path -client/ingest.ts" })).toEqual(["old"]);
	});
	test("search filters by time, machine, project and kind", async () => {
		expect(await search({ query: "tunnel" })).toEqual(["c:0", "b:0", "a:0"]);
		expect(await search({ query: "tunnel", since: "2026-12-05", until: "2026-12-11" })).toEqual(["b:0"]);
		expect(await search({ query: "tunnel", machine: "mac", project: "p" })).toEqual(["a:0"]);
		expect(await search({ query: "xm.ts OR tunnel", kind: "reply" })).toEqual(["a:2"]);
	});
	test("relevance puts the densest match first", async () => {
		expect((await search({ query: "tunnel", sort: "relevance" }))[0]).toBe("b:0");
	});
	test("oldest puts the first time first", async () => {
		expect(await search({ query: "tunnel", sort: "oldest" })).toEqual(["a:0", "b:0", "c:0"]);
		expect(await search({ query: "tunnel", sort: "oldest", limit: 1, since: "2026-12-05" })).toEqual(["b:0"]);
		expect(await search({ query: "tunnel", sort: "oldest", exact: true, limit: 2 })).toEqual(["a:0", "b:0"]);
	});
	test("bad input is a 400 that names the field", async () => {
		for (const [body, field] of [[{}, "query"], [{ query: 5 }, "query"], [{ query: "x", project: 5 }, "project"],
			[{ query: "x", kind: "nope" }, "kind"], [{ query: "x", since: "soon" }, "since"], [{ query: "x", sort: "best" }, "sort"]] as const) {
			const reply = await call("/x/search", body);
			expect(reply.status).toBe(400);
			expect(reply.body.error).toContain(field);
		}
		expect((await call("/x/session?id=s1&offset=-1")).status).toBe(400);
	});
	test("malformed bodies are 400, never 503", async () => {
		for (const path of ["/x/search", "/x/ingest", "/x/work-state"]) {
			for (const body of [null, 5, []]) expect((await call(path, body)).status).toBe(400);
		}
		expect((await call("/x/ingest", { events: [event("z", "s", "2026-12-01T10:00:00Z", "t", { tool: 5 })] })).status).toBe(400);
		expect((await call("/x/work-state", { project: 5, list: "l", fields: { a: 1 } })).status).toBe(400);
		expect((await call("/x/search", { query: "tun\u0000nel" })).status).toBe(200);
		// Postgres fails on a query of many thousand words.
		for (const query of ["a ".repeat(20_000), "x".repeat(100_000)]) expect((await call("/x/search", { query })).status).toBe(200);
	});
	test("session pages through every event in block order", async () => {
		const first = (await call("/x/session?id=s4&limit=5")).body;
		expect(first.total).toBe(12);
		expect(first.next_offset).toBe(5);
		const seen: string[] = [];
		for (let offset: number | null = 0; offset !== null;) {
			const page: any = (await call(`/x/session?id=s4&limit=5&offset=${offset}`)).body;
			seen.push(...page.events.map((e: { text: string }) => e.text));
			offset = page.next_offset;
		}
		expect(seen).toEqual(Array.from({ length: 12 }, (_, i) => `block${i}`));
		expect((await call("/x/session?id=s1&kind=reply")).body.events).toHaveLength(1);
	});
	test("sessions lists those active in the range, newest first", async () => {
		const ids = async (query: string) => (await call(`/x/sessions?${query}`)).body.sessions.map((s: { session_id: string }) => s.session_id);
		expect(await ids("")).toEqual(["s3", "s2", "s1"]);
		expect(await ids("project=p&until=2026-12-05")).toEqual(["s1"]);
		expect(await ids("machine=box")).toEqual(["s2"]);
	});
	test("stats counts per project, machine and tool", async () => {
		const { body } = await call("/x/stats?since=2026-11-01");
		expect(body.totals).toMatchObject({ events: 17, sessions: 4, prompts: 3 });
		expect(body.projects[0]).toEqual({ project: "p", sessions: 3, events: 16 });
		expect(body.tools).toEqual([{ tool: "Edit", calls: 1 }]);
		expect((await call("/x/stats?since=2026-12-13")).body).toMatchObject({ projects: [], machines: [], tools: [] });
	});
	test("re-ingesting the same events adds nothing", async () => {
		const again = await call("/x/ingest", { events: [event("a:0", "s1", "2026-12-01T10:00:00Z", "why does the tunnel drop")] });
		expect(again.body.inserted).toBe(0);
		expect((await call("/x/sessions?machine=mac&project=p")).body.sessions[0].events).toBe(3);
	});
	test("secrets are removed before storing", async () => {
		const secret = ["gh", "p_", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6"].join("");
		await call("/x/ingest", { events: [event("sec", "s5", "2026-12-20T10:00:00Z", `my key is ${secret}`)] });
		await call("/x/work-state", { project: "p", list: "sec", fields: { note: secret } });
		const { body } = await call("/x/session?id=s5");
		expect(body.events[0].text).toBe("my key is [secret removed: github-token]");
		expect(body.session.first_prompt).not.toContain(secret);
		expect((await call("/x/work-state?project=p&list=sec")).body.lists[0].state.note).toBe("[secret removed: github-token]");
	});
	test("redact cleans what was stored before, batch by batch, and only when told to", async () => {
		const secret = ["gh", "p_", "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6"].join("");
		await sql`INSERT INTO xm.events (uuid, session_id, ts, kind, text, project, machine)
			SELECT 'r' || lpad(i::text, 5, '0'), 'sr', now(), 'prompt', 'plain ' || i, 'red', 'mac' FROM generate_series(1, 2500) i`;
		// The token crosses the 2,000 characters that the session row keeps.
		const text = `${"x".repeat(1980)} ${secret} end`;
		await sql`UPDATE xm.events SET text = ${text}, ts = '2026-01-01' WHERE uuid = 'r00001'`;
		await sql`INSERT INTO xm.sessions (session_id, project, machine, first_ts, last_ts, first_prompt, events) VALUES ('sr', 'red', 'mac', now(), now(), ${text.slice(0, 2000)}, 2500)`;
		await sql`INSERT INTO xm.work_state (project, list_name, fields) VALUES ('red', 'l', ${JSON.stringify({ note: secret, n: 1 })}::text::jsonb)`;
		const all = async (dry_run?: boolean) => {
			const sum = { events: 0, list_entries: 0, calls: 0 };
			for (let after: string | null | undefined; after !== null;) {
				const { status, body }: { status: number; body: any } = await call("/x/redact", { after, dry_run });
				expect(status).toBe(200);
				sum.events += body.events; sum.list_entries += body.list_entries; sum.calls++;
				after = body.next;
			}
			return sum;
		};
		expect(await all()).toEqual({ events: 1, list_entries: 1, calls: 2 });
		expect((await sql`SELECT text FROM xm.events WHERE uuid = 'r00001'`)[0].text).toBe(text);
		expect(await all(false)).toEqual({ events: 1, list_entries: 1, calls: 2 });
		expect(await all(false)).toEqual({ events: 0, list_entries: 0, calls: 2 });
		const [row] = await sql`SELECT e.text, s.first_prompt FROM xm.events e JOIN xm.sessions s USING (session_id) WHERE uuid = 'r00001'`;
		expect(row.text).toEndWith(" [secret removed: github-token] end");
		expect(row.first_prompt).not.toContain("gh" + "p_");
		expect((await call("/x/work-state?project=red")).body.lists[0].state).toEqual({ note: "[secret removed: github-token]", n: 1 });
		expect((await call("/x/redact", { dry_run: "no" })).status).toBe(400);
		// A chosen text, as written: `.` is no pattern, and known secrets stay.
		await sql`UPDATE xm.events SET text = ${`Ask j.doe, not jxdoe. ${secret} j.doe`} WHERE uuid = 'r00001'`;
		await sql`UPDATE xm.work_state SET fields = ${JSON.stringify({ note: "call j.doe" })}::text::jsonb WHERE project = 'red'`;
		expect((await call("/x/redact", { text: "j.doe", dry_run: false })).body).toMatchObject({ events: 1, list_entries: 1, chosen: true });
		const [chosen] = await sql`SELECT e.text, s.first_prompt FROM xm.events e JOIN xm.sessions s USING (session_id) WHERE uuid = 'r00001'`;
		expect(chosen).toEqual({ text: `Ask [removed], not jxdoe. ${secret} [removed]`, first_prompt: `Ask [removed], not jxdoe. ${secret} [removed]` });
		expect((await call("/x/work-state?project=red")).body.lists[0].state).toEqual({ note: "call [removed]" });
		expect((await call("/x/redact", { text: "abc" })).status).toBe(400);
		await sql`DELETE FROM xm.events WHERE session_id = 'sr'`;
		await sql`DELETE FROM xm.sessions WHERE session_id = 'sr'`;
	});
	test("a deleted session is gone and cannot be ingested again", async () => {
		const doomed = event("del", "s6", "2026-12-21T10:00:00Z", "doomed words");
		await call("/x/ingest", { events: [doomed] });
		const remove = async () => {
			const response = await handleXm(sql, new Request("http://x/x/session?id=s6", { method: "DELETE" }), "/x/session");
			return { status: response.status, body: await response.json() };
		};
		expect(await remove()).toEqual({ status: 200, body: { deleted: "s6", events: 1 } });
		expect((await remove()).status).toBe(404);
		const again = await call("/x/ingest", { events: [doomed, event("kept", "s7", "2026-12-21T10:00:00Z", "kept words")] });
		expect(again.body.inserted).toBe(1);
		expect(await search({ query: "doomed" })).toEqual([]);
		expect((await call("/x/session?id=s6")).status).toBe(404);
	});
	test("work_state folds items and closes a finished list", async () => {
		const write = (fields: Record<string, unknown>) => call("/x/work-state", { project: "p", list: "l", fields });
		expect((await write({ task: "one", status: "todo" })).body.lists[0].items).toHaveLength(1);
		expect((await write({ task: "one", status: "done" })).body.lists).toEqual([]);
	});
	test("folders that hold projects: new and stored work is sorted, chosen names stay", async () => {
		const at = (uuid: string, cwd: string | null, project: string) => event(uuid, `s-${uuid}`, "2026-12-22T10:00:00Z", `sorted ${uuid}`, { cwd, project });
		await call("/x/ingest", { events: [at("f1", "/Users/a/Code/me/shop/api", "Code"), at("f2", "/Users/a/Code/me/shop", "chosen"), at("f3", "/Users/a/Code/other", "Code")] });
		const projectsOf = async () => Object.fromEntries((await sql`SELECT uuid, project FROM xm.events WHERE uuid LIKE 'f_' ORDER BY uuid`).map((r: any) => [r.uuid, r.project]));
		expect((await call("/x/projects", { folders: ["Code/me"] })).body.folders).toEqual(["Code/me"]);
		expect((await call("/x/projects/sort", {})).body).toMatchObject({ events: 1, sessions: 1, next: null });
		expect(await projectsOf()).toEqual({ f1: "shop", f2: "chosen", f3: "Code" });
		expect((await call("/x/projects/sort", {})).body).toMatchObject({ events: 0, sessions: 0 });
		// The old client's name is corrected on another machine too, and the folder decides what a request is about.
		await call("/x/ingest", { events: [at("f4", "/home/b/Code/me/shop/web", "Code")] });
		expect((await projectsOf()).f4).toBe("shop");
		const here = new URLSearchParams({ project: "Code", cwd: "/home/b/Code/me/shop/docs" });
		expect((await call(`/x/context?${here}`)).body).toMatchObject({ project: "shop", sessions: [{ session_id: expect.any(String) }, { session_id: expect.any(String) }] });
		expect(await search({ query: "sorted", project: "Code", cwd: "/home/b/Code/me/shop" })).toHaveLength(2);
		expect((await call("/x/work-state", { project: "Code", cwd: "/home/b/Code/me/shop", list: "x", fields: { task: "t" } })).body.project).toBe("shop");
		expect((await call("/x/projects", { folders: [] })).body.projects.map((p: any) => p.project)).toContain("shop");
		await call("/x/projects/sort", {});
		expect(await projectsOf()).toEqual({ f1: "Code", f2: "chosen", f3: "Code", f4: "Code" });
		for (const folders of ["x", ["/a"], ["../a"], [""], [1]]) expect((await call("/x/projects", { folders })).status).toBe(400);
	});
});
