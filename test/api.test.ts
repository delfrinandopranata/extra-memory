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
		const mine = `${project}-many`, start = Date.parse("2026-02-01T00:00:00Z"), total = 5200, first = "everywhere needle 古い記録";
		const all = Array.from({ length: total }, (_, n) => event(10_000 + n, { project: mine, session_id: `many-${run}`, ts: new Date(start + n * 1000).toISOString(), text: n === 0 ? first : `everywhere ${n} 新記録` }));
		for (let i = 0; i < total; i += 1000) await call("/x/ingest", { events: all.slice(i, i + 1000) });
		const found = async (query: string, more = {}) => (await call("/x/search", { query, project: mine, ...more })).body.results.map((r: any) => r.text);
		expect(await found("everywhere", { limit: 3 })).toEqual(["everywhere 5199 新記録", "everywhere 5198 新記録", "everywhere 5197 新記録"]);
		expect(await found("needle")).toEqual([first]);
		expect(await found("needle OR everywhere", { limit: 2, until: "2026-02-01T00:00:02Z" })).toEqual(["everywhere 1 新記録", first]);
		expect(await found("needle", { sort: "relevance" })).toEqual([first]);
		expect(await found("needle", { kind: "reply" })).toEqual([]);
		// The same for what the index can't find, in the newest events, in all and from the oldest on.
		for (const exact of [false, true]) {
			expect(await found("記録", { exact, limit: 2 })).toEqual(["everywhere 5199 新記録", "everywhere 5198 新記録"]);
			expect(await found("記録", { exact, limit: 2, sort: "oldest" })).toEqual([first, "everywhere 1 新記録"]);
			expect(await found("古い", { exact })).toEqual([first]);
			expect(await found("古い", { exact, since: "2026-02-01T00:00:01Z" })).toEqual([]);
			expect(await found("記録", { exact, until: "2026-02-01T00:00:02Z" })).toEqual(["everywhere 1 新記録", first]);
		}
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

	test("stats counts each day of a time zone, for one machine or AI tool, up to a time", async () => {
		const mine = `${project}-days`, at = (n: number, ts: string, over = {}) => event(8000 + n, { project: mine, session_id: `days-${run}`, ts, ...over });
		await call("/x/ingest", { events: [at(1, "2026-03-01T16:00:00Z"), at(2, "2026-03-01T18:00:00Z", { kind: "reply" }), at(3, "2026-03-02T01:00:00Z", { session_id: `days-2-${run}`, machine: "other", client: "codex" }),
			...Array.from({ length: 32 }, (_, n) => at(10 + n, new Date(Date.UTC(2026, 0, 1 + n)).toISOString(), { session_id: `days-3-${run}`, client: "old" }))] });
		const stats = async (query: string) => (await call(`/x/stats?project=${mine}&${query}`));
		expect((await stats("since=2026-03-01&timezone=Asia/Jakarta")).body).toMatchObject({ timezone: "Asia/Jakarta", day_count: 2, totals: { events: 3, sessions: 2 },
			days: [{ day: "2026-03-02", sessions: 2, prompts: 1, events: 2 }, { day: "2026-03-01", sessions: 1, prompts: 1, events: 1 }] });
		expect((await stats("since=2026-03-01")).body.days).toBeUndefined();
		for (const filter of ["machine=other", "client=CODEX"]) expect((await stats(`since=2026-03-01&${filter}`)).body.totals).toMatchObject({ events: 1, sessions: 1 });
		const old = (await stats("since=2026-01-01&until=2026-02-10&timezone=UTC")).body;
		expect([old.day_count, old.days.length, old.days[0].day, old.totals.events]).toEqual([32, 31, "2026-02-01", 32]);
		expect((await stats("timezone=%2B08")).status).toBe(400);
	});

	test("around gives one event in full, in the middle of its session", async () => {
		const long = `start ${"x".repeat(5000)} end`, ts = "2026-04-01T10:00:00Z", id = `around-${run}`;
		// Blocks of one time: block 10 comes after block 9, not after block 1.
		const blocks = Array.from({ length: 12 }, (_, n) => event(0, { uuid: `${id}:${n}`, session_id: id, ts, text: n === 10 ? long : `block${n}` }));
		await call("/x/ingest", { events: [...blocks, event(0, { uuid: `${id}-next`, session_id: id, ts: "2026-04-01T10:01:00Z", text: long })] });
		const page = async (query: string) => (await call(`/x/session?${query}`)).body;
		const middle = await page(`around=${id}:10&limit=3`);
		expect(middle).toMatchObject({ session: { session_id: id }, total: 13, offset: 9, next_offset: 12, events: [{ text: "block9" }, { uuid: `${id}:10`, text: long, length: long.length }, { text: "block11" }] });
		const all = await page(`id=${id}&full=true&limit=1000`);
		expect([all.events[10].text, all.events[12].text]).toEqual([long, long]);
		expect((await call(`/x/session?id=${id}&full=yes`)).status).toBe(400);
		const last = await page(`around=${id}:11`);
		expect(last).toMatchObject({ offset: 1, next_offset: null });
		expect(last.events.at(-1)).toMatchObject({ uuid: `${id}-next`, length: long.length });
		expect(last.events.at(-1).text).toHaveLength(600);
		expect((await page(`id=${id}&around=${id}:0&limit=2`)).events).toMatchObject([{ text: "block0" }, { text: "block1" }]);
		expect((await page(`around=${id}:5&limit=1`)).events).toMatchObject([{ text: "block5" }]);
		expect((await call("/x/session?around=nope")).status).toBe(404);
		for (const wrong of ["", `?around=${id}:1&offset=5`, `?around=${id}:1&kind=reply`, `?around=${id}:1&id=s-${run}`]) expect((await call(`/x/session${wrong}`)).status).toBe(400);
	});

	test("a star finds words by their beginning, also in paths, versions and beside a text without spaces", async () => {
		const mine = `${project}-star`, texts = ["we deployed it", "the deployment of 2.40.1", "see src/server/xmlparse.ts", "redeploy don't", "数据库 deploys", "auto-deployer"];
		await call("/x/ingest", { events: texts.map((text, n) => event(970 + n, { project: mine, text })) });
		const found = async (query: string, more = {}) => (await call("/x/search", { query, project: mine, ...more })).body.results.map((r: any) => Number(r.uuid.split("-").at(-1)) - 970).sort();
		expect(await found("deploy")).toEqual([]);
		expect((await call("/x/search", { query: "deploy we", project: mine })).body).toMatchObject({ results: [], try: "deploy* we*" });
		const plain = (await call("/x/search", { query: "deploy we", project: mine, suggest: false })).body;
		expect([plain.results, plain.try]).toEqual([[], undefined]);
		expect((await call("/x/search", { query: "deploy we", suggest: "no" })).status).toBe(400);
		for (const query of ["deployed", "deploy*", "nowhere", "deploy nowhere"]) expect((await call("/x/search", { query, project: mine })).body.try).toBeUndefined();
		expect(await found("deploy*")).toEqual([0, 1, 4, 5]);
		expect(await found("DEPLOY*", { sort: "relevance" })).toEqual([0, 1, 4, 5]);
		expect(await found("deploy* -deployment")).toEqual([0, 4, 5]);
		expect(await found("we* -deploy*")).toEqual([]);
		expect(await found("server/xml*")).toEqual([2]);
		expect(await found("2.4*")).toEqual([1]);
		expect(await found("2.40.1*")).toEqual([1]);
		expect(await found("auto-depl*")).toEqual([5]);
		expect(await found("数据 deploy*")).toEqual([4]);
		expect(await found('"deploy*"')).toEqual([]);
		expect(await found("redep* OR xmlp*")).toEqual([2, 3]);
		expect(await found("***")).toEqual([]);
	});

	test("search can stay inside one session, in any project", async () => {
		const own = `inside-${run}`;
		await call("/x/ingest", { events: [...["alpha one", "beta", "数据库 alpha"].map((text, n) => event(980 + n, { project: `${project}-in`, session_id: own, text })), event(985, { session_id: `beside-${run}`, text: "alpha 数据库 outside" })] });
		const found = async (query: string, more = {}) => (await call("/x/search", { query, session: own, ...more })).body.results?.map((r: any) => Number(r.uuid.split("-").at(-1)) - 980).sort();
		expect(await found("alpha")).toEqual([0, 2]);
		expect(await found("数据")).toEqual([2]);
		expect(await found("alpha", { sort: "relevance", session: own.slice(0, -2), cwd: "/elsewhere" })).toEqual([0, 2]);
		expect(await found("outside")).toEqual([]);
		expect((await call("/x/search", { query: "alpha", session: own })).body.session).toBe(own);
		expect((await call("/x/search", { query: "alpha", session: "none-such" })).status).toBe(404);
		expect((await call("/x/search", { query: "alpha", session: own, project })).status).toBe(400);
	});

	test("search finds a part of a text without spaces, with every filter", async () => {
		const mine = `${project}-cjk`, texts = ["修复数据库连接超时的问题", "数据库备份 done", "WiFi設定を変更", "เชื่อมต่อฐานข้อมูล", "plain words"];
		await call("/x/ingest", { events: [...texts.map((text, n) => event(950 + n, { project: mine, text })), event(955, { project: mine, kind: "tool", tool: "Bash", text: `${"x ".repeat(500)}数据库 数据库` })] });
		const found = async (query: string, more = {}) => (await call("/x/search", { query, project: mine, ...more })).body.results.map((r: any) => Number(r.uuid.split("-").at(-1)) - 950);
		expect(await found("数据库")).toEqual([5, 1, 0]);
		expect(await found("数据库 连接")).toEqual([0]);
		expect(await found("数据库 -连接", { kind: "prompt" })).toEqual([1]);
		expect(await found("数据库 done")).toEqual([1]);
		expect(await found("连接 OR plain")).toEqual([4, 0]);
		expect(await found('"wifi設定"')).toEqual([2]);
		expect(await found("ฐานข้อมูล")).toEqual([3]);
		expect(await found("数据库", { limit: 1 })).toEqual([5]);
		expect((await found("数据库", { sort: "relevance" })).sort()).toEqual([0, 1, 5]);
		expect(await found("数据库", { sort: "oldest", limit: 2 })).toEqual([0, 1]);
		expect(await found("没有")).toEqual([]);
		expect(await found("100%数")).toEqual([]);
		expect((await call("/x/search", { query: "数据库", project: mine, limit: 1 })).body.results[0].text).toContain("数据库");
	});

	test("file finds the sessions that changed or named a file, and does not take a mention for a change", async () => {
		const mine = `${project}-file`;
		const calls: [string, string, string][] = [
			["claude", "Edit", JSON.stringify({ file_path: "/Users/x/shop/src/main.ts", old_string: "a", new_string: "b" })],
			["claude", "Read", JSON.stringify({ file_path: "/Users/x/shop/src/main.ts" })],
			["codex", "apply_patch", "*** Begin Patch\n*** Update File: src/main.ts\n@@\n-a\n+b\n*** End Patch"],
			["codex-json", "apply_patch", JSON.stringify({ input: "*** Begin Patch\n*** Add File: src/main.ts\n+b" })],
			["windows", "write", JSON.stringify({ filePath: "C:\\shop\\src\\main.ts", content: "x" })],
			["reader", "Bash", JSON.stringify({ command: "cat src/main.ts" })],
			["docs", "Edit", JSON.stringify({ file_path: "/w/README.md", new_string: "see src/main.ts" })],
			["docs-patch", "apply_patch", "*** Update File: README.md\n+see src/main.ts"],
			["other", "Edit", JSON.stringify({ file_path: "/w/src/main.tsx", new_string: "" })],
			["other", "Edit", JSON.stringify({ file_path: "/w/lib/main.ts", new_string: "" })],
		];
		await call("/x/ingest", { events: calls.flatMap(([session, tool, text], n) => [
			event(500 + n * 2, { project: mine, session_id: `${session}-${run}`, text: `ask ${session} about src/main.ts` }), event(501 + n * 2, { project: mine, session_id: `${session}-${run}`, kind: "tool", tool, text })]) });
		const find = (path: string, more = {}) => call(`/x/file?${new URLSearchParams({ project: mine, path, ...more })}`);
		const found = async (path: string, more = {}) => (await find(path, more)).body.sessions.map((s: any) => [s.session_id.replace(`-${run}`, ""), s.changes, s.calls]);
		expect(await found("src/main.ts")).toEqual([["docs-patch", 0, 1], ["docs", 0, 1], ["reader", 0, 1], ["windows", 1, 1], ["codex-json", 1, 1], ["codex", 1, 1], ["claude", 1, 2]]);
		expect(await found("./src/main.ts", { changed: "true", limit: 2 })).toEqual([["windows", 1, 1], ["codex-json", 1, 1]]);
		expect(await found("main.ts", { changed: "true" })).toHaveLength(5);
		expect(await found("ain.ts")).toEqual([]);
		// The change is opened, not the later read.
		expect((await find("src/main.ts", { changed: "true" })).body.sessions.at(-1)).toMatchObject({ event: `${run}-501`, first_prompt: "ask claude about src/main.ts", project: mine });
		for (const wrong of ["", "/", 'a"b']) expect((await find(wrong)).status).toBe(400);
		expect((await find("a", { changed: "yes" })).status).toBe(400);
		// One session, only its edits of a file, or of any.
		const edits = async (session: string, changed: string, more = {}) => (await call(`/x/session?${new URLSearchParams({ id: `${session}-${run}`, changed, ...more })}`)).body;
		expect(await edits("claude", "main.ts")).toMatchObject({ total: 1, next_offset: null, events: [{ kind: "tool" }] });
		expect((await edits("claude", "*")).total).toBe(1);
		expect((await edits("reader", "*")).total).toBe(0);
		expect([(await edits("other", "*")).total, (await edits("other", "src/main.ts")).total, (await edits("other", "main.ts")).total]).toEqual([2, 0, 1]);
		expect(await edits("other", "*", { limit: 1 })).toMatchObject({ total: 2, next_offset: 1 });
		expect((await call(`/x/session?around=${run}-501&changed=*`)).status).toBe(400);
		for (const odd of ["a(b[c.ts", "src/[id]/page.tsx", "a b/ü-1.md", "-x.ts", "$a^{2}|*.ts"]) expect((await find(odd)).body.sessions).toEqual([]);
	});

	test("files lists what edit tools changed, with one path for all machines", async () => {
		const mine = `${project}-files`;
		const calls: [string, string, string | null, string][] = [
			["one", "Edit", `/Users/a/${mine}`, JSON.stringify({ file_path: `/Users/a/${mine}/src/main.ts`, new_string: '"path": "no.ts"' })],
			["one", "Read", `/Users/a/${mine}`, JSON.stringify({ file_path: `/Users/a/${mine}/read.ts` })],
			["two", "apply_patch", `/home/b/${mine}/src`, JSON.stringify({ input: "*** Begin Patch\n*** Update File: main.ts\n+*** Add File: no.ts\n*** Add File: ../docs/a b.md\n+x" })],
			["two", "Write", `/home/b/${mine}/src`, `{"file_path":"/etc/app.conf","content":"cut off`],
			["two", "write", `C:\\w\\${mine}`, JSON.stringify({ filePath: `C:\\w\\${mine}\\src\\main.ts` })],
			["three", "edit", `/home/b/${mine}`, JSON.stringify({ input: "@@:open src/main.ts\n@@:find\na\n@@:rep\nb" })],
		];
		await call("/x/ingest", { events: calls.map(([session, tool, cwd, text], n) => event(7700 + n, { project: mine, session_id: `files-${session}-${run}`, kind: "tool", tool, text, cwd })) });
		const files = async (query: object) => (await call(`/x/files?${new URLSearchParams({ ...query })}`)).body;
		const all = await files({ project: mine });
		expect(all.files.map((f: any) => [f.path, f.changes, f.sessions])).toEqual([["src/main.ts", 4, 3], ["/etc/app.conf", 1, 1], ["docs/a b.md", 1, 1]]);
		expect(all).toMatchObject({ project: mine, session: null, total: 3, truncated: false, files: [{ event: `${run}-7705`, session_id: `files-three-${run}` }, {}, {}] });
		expect(await files({ session: `files-one-${run}` })).toMatchObject({ session: `files-one-${run}`, total: 1, files: [{ path: "src/main.ts", changes: 1 }] });
		expect(await files({ project: mine, limit: "1" })).toMatchObject({ total: 3, files: [{ path: "src/main.ts" }] });
		expect((await call(`/x/file?path=main.ts&changed=true&project=${mine}`)).body.sessions.map((s: any) => s.session_id)).toContain(`files-three-${run}`);
		expect((await files({ project: mine, query: "MAIN src" })).files.map((f: any) => f.path)).toEqual(["src/main.ts"]);
		expect((await call("/x/files?session=none-such")).status).toBe(404);
		expect((await call(`/x/files?session=files-one-${run}&project=${mine}`)).status).toBe(400);
	});

	test("an exact search finds a text with its punctuation and capitals, also in the input of a tool", async () => {
		const mine = `${project}-exact`;
		const texts: [string, object][] = [["call retry(3, { wait: 1 }) here", {}], ["call Retry 3 wait 1", {}], [JSON.stringify({ new_string: 'say("hi");\nretry(3, {' }), { kind: "tool", tool: "Edit" }], [`${"long ".repeat(200)}retry(3, { end`, { kind: "reply" }]];
		await call("/x/ingest", { events: texts.map(([text, more], n) => event(8700 + n, { project: mine, text, ...more })) });
		const search = async (query: string, more = {}) => (await call("/x/search", { query, project: mine, exact: true, ...more })).body;
		const all = await search("retry(3, {");
		expect(all).toMatchObject({ exact: true, project: mine });
		expect(all.results.map((r: any) => r.uuid)).toEqual([3, 2, 0].map((n) => `${run}-${8700 + n}`));
		expect(all.results[0].text).toMatch(/^…long .*retry\(3, \{ end$/);
		expect((await search('say("hi");\nretry')).results).toHaveLength(1);
		expect((await search("retry(3, {", { kind: "reply" })).results).toHaveLength(1);
		expect((await search("RETRY(3")).results).toEqual([]);
		for (const other of ["100%_", "retry(_", "call%here", "%", "\\\\"]) expect((await search(other)).results).toEqual([]);
		expect((await call("/x/search", { query: "a", exact: true, sort: "relevance" })).status).toBe(400);
		expect((await call("/x/search", { query: "a", exact: "yes" })).status).toBe(400);
	});

	test("a search can look at the calls of one tool only", async () => {
		const mine = `${project}-tool`;
		await call("/x/ingest", { events: [["Bash", "deploy 数据库"], ["WebFetch", "deploy 数据库"], [null, "deploy 数据库"]].map(([tool, text], n) => event(8800 + n, { project: mine, text, tool, ...(tool ? { kind: "tool" } : {}) })) });
		for (const more of [{ query: "deploy" }, { query: "deploy", sort: "relevance" }, { query: "数据" }, { query: "deploy", exact: true }]) {
			const { body } = await call("/x/search", { project: mine, tool: "webfetch", ...more });
			expect([body.tool, body.results.map((r: any) => r.uuid)]).toEqual(["webfetch", [`${run}-8801`]]);
			expect((await call("/x/search", { project: mine, ...more })).body.results).toHaveLength(3);
		}
		expect((await call("/x/stats")).body.database_bytes).toBeGreaterThan(1e6);
	});

	test("links lists the web addresses in every kind of text, each once", async () => {
		const mine = `${project}-links`;
		const texts: [string, string, object?][] = [["one", "look at https://bun.sh/docs."], ["two", "I read https://bun.sh/docs and http://localhost:3000", { kind: "reply" }],
			["two", JSON.stringify({ url: "https://github.com/a/b/Issues/1" }), { kind: "tool", tool: "WebFetch" }], ["two", "no address"]];
		await call("/x/ingest", { events: texts.map(([session, text, more], n) => event(8900 + n, { project: mine, session_id: `link-${session}-${run}`, text, ...more })) });
		const all = (await call(`/x/links?project=${mine}`)).body;
		expect(all.links.map((l: any) => [l.url, l.times, l.sessions])).toEqual([["https://github.com/a/b/Issues/1", 1, 1], ["https://bun.sh/docs", 2, 2]]);
		expect(all).toMatchObject({ project: mine, session: null, total: 2, truncated: false });
		expect((await call(`/x/links?project=${mine}&query=issues+github`)).body).toMatchObject({ total: 1, links: [{ event: `${run}-8902` }] });
		expect((await call(`/x/links?project=${mine}&sort=often&limit=1`)).body).toMatchObject({ total: 2, links: [{ url: "https://bun.sh/docs", times: 2 }] });
		expect((await call(`/x/links?session=link-one-${run}`)).body).toMatchObject({ session: `link-one-${run}`, total: 1 });
		expect((await call("/x/links?session=none-such")).status).toBe(404);
	});

	test("sessions come in pages", async () => {
		const mine = `${project}-pages`;
		await call("/x/ingest", { events: [0, 1, 2].map((n) => event(9000 + n, { project: mine, session_id: `page-${n}-${run}` })) });
		const page = async (query: string) => { const { body } = await call(`/x/sessions?project=${mine}&${query}`); return [body.sessions.map((s: any) => s.session_id.split("-")[1]).join(""), body.next_offset]; };
		expect([await page("limit=2"), await page("limit=2&offset=2"), await page("limit=3"), await page("offset=9")]).toEqual([["21", 2], ["0", null], ["210", null], ["", null]]);
		expect((await call("/x/sessions?offset=-1")).status).toBe(400);
	});

	test("related finds the sessions that changed the same files, a rare one first", async () => {
		const mine = `${project}-related`, of = (session: string) => `rel-${session}-${run}`;
		const calls: [string, string, string?][] = [["a", "main.ts"], ["a", "rare.ts"], ["a", "own.ts"], ["b", "rare.ts"], ["c", "main.ts"], ["d", "main.ts"], ["d", "main.ts"], ["e", "other.ts"], ["f", "main.ts", "elsewhere"], ["g", "lonely.ts"]];
		await call("/x/ingest", { events: [...calls.map(([session, path, where = mine], n) => event(8600 + n, { project: where, session_id: of(session), kind: "tool", tool: "Edit", cwd: `/h/${where}`, text: JSON.stringify({ file_path: `/h/${where}/${path}` }) })),
			event(8620, { project: mine, session_id: of("talk") })] });
		const { status, body } = await call(`/x/related?id=${of("a")}`);
		expect(status).toBe(200);
		expect(body.sessions.map((s: any) => [s.session_id, s.files_shared, s.files])).toEqual([[of("b"), 1, ["rare.ts"]], [of("d"), 1, ["main.ts"]], [of("c"), 1, ["main.ts"]]]);
		expect(body).toMatchObject({ session: of("a"), project: mine, files_changed: 3, total: 3, truncated: false });
		expect((await call(`/x/related?id=${of("a")}&limit=1`)).body).toMatchObject({ total: 3, sessions: [{ session_id: of("b"), machine: expect.any(String) }] });
		expect((await call(`/x/related?id=${of("g")}`)).body).toMatchObject({ files_changed: 1, total: 0, sessions: [] });
		expect((await call(`/x/related?id=${of("talk")}`)).body).toMatchObject({ files_changed: 0, sessions: [] });
		expect((await call("/x/related?id=none-such")).status).toBe(404);
		expect((await call("/x/related")).status).toBe(400);
	});

	test("commands lists what shell tools ran, each command once", async () => {
		const mine = `${project}-commands`;
		const calls: [string, string, object][] = [["one", "Bash", { command: "bun test" }], ["two", "shell", { command: ["bash", "-lc", "bun test"] }], ["two", "run_shell_command", { command: "docker build -t Shop ." }],
			["two", "Write", { file_path: "a", content: '"command": "no"' }], ["two", "exec_command", { cmd: "ls" }]];
		await call("/x/ingest", { events: calls.map(([session, tool, input], n) => event(8500 + n, { project: mine, session_id: `ran-${session}-${run}`, kind: "tool", tool, text: JSON.stringify(input) })) });
		const commands = async (query: object) => (await call(`/x/commands?${new URLSearchParams({ ...query })}`)).body;
		const all = await commands({ project: mine });
		expect(all.commands.map((c: any) => [c.command, c.runs, c.sessions])).toEqual([["ls", 1, 1], ["docker build -t Shop .", 1, 1], ["bun test", 2, 2]]);
		expect(all).toMatchObject({ project: mine, session: null, total: 3, truncated: false });
		expect(await commands({ project: mine, query: "shop DOCK" })).toMatchObject({ total: 1, commands: [{ event: `${run}-8502`, session_id: `ran-two-${run}` }] });
		expect(await commands({ session: `ran-one-${run}` })).toMatchObject({ session: `ran-one-${run}`, total: 1, commands: [{ command: "bun test", runs: 1 }] });
		expect((await commands({ project: mine, sort: "often" })).commands.map((c: any) => [c.command, c.runs])).toEqual([["bun test", 2], ["ls", 1], ["docker build -t Shop .", 1]]);
		expect(await commands({ project: mine, sort: "often", limit: "1" })).toMatchObject({ total: 3, commands: [{ command: "bun test" }] });
		expect((await call(`/x/commands?project=${mine}&sort=best`)).status).toBe(400);
		expect((await call("/x/commands?session=none-such")).status).toBe(404);
	});

	test("a search that finds nothing names one with fewer words that does", async () => {
		const mine = `${project}-fewer`;
		await call("/x/ingest", { events: ["alpha beta gamma", "alpha delta secret", "epsilon"].map((text, n) => event(7900 + n, { project: mine, text })) });
		const hint = async (query: string) => (await call("/x/search", { query, project: mine })).body.try;
		expect(await hint("alpha beta nowhere")).toBe("alpha beta");
		expect(await hint("alpha beta delta")).toBe("alpha beta");
		expect(await hint("beta epsilon")).toBe("beta OR epsilon");
		expect(await hint("beta epsilon delta -secret")).toBe("beta -secret OR epsilon -secret");
		expect(await hint("nowhere nothing")).toBeUndefined();
		expect((await call("/x/search", { query: "beta -secret OR epsilon -secret", project: mine })).body.results).toHaveLength(2);
	});

	test("a mistyped word gets the spelling of a close one that the memory knows", async () => {
		const mine = `${project}-spell`;
		await call("/x/ingest", { events: ["Kubernetes zimbelkraut rollout", "zimbelkraut", "zimbelkrank 'quote\" here"].map((text, n) => event(18900 + n, { project: mine, text })) });
		const hint = async (query: string, more = {}) => { const { try: other, respelled } = (await call("/x/search", { query, project: mine, ...more })).body; return [other, respelled]; };
		expect(await hint("Zimbelkruat")).toEqual(["zimbelkraut", { Zimbelkruat: "zimbelkraut" }]);
		expect(await hint("rollout zimblkraut -quote")).toEqual(["rollout zimbelkraut -quote", { zimblkraut: "zimbelkraut" }]);
		expect(await hint("zimbelkraut kubernets", { per: "session" })).toEqual(["zimbelkraut kubernetes", { kubernets: "kubernetes" }]);
		// Known elsewhere in the memory, another first letter, too far away, a phrase, or not asked for.
		await call("/x/ingest", { events: [event(18910, { project: `${mine}-other`, text: "zimbelkrant" })] });
		for (const query of ["zimbelkrant", "rimbelkraut", "zimbelkxxxx", '"zimbelkruat"']) expect(await hint(query)).toEqual([undefined, undefined]);
		expect(await hint("zimbelkruat", { suggest: false })).toEqual([undefined, undefined]);
		expect(await hint("zimbelkruat", { exact: true })).toEqual([undefined, undefined]);
	});

	test("the lists of every project are read together, and one is changed only by its project", async () => {
		const [a, b] = [`${project}-la`, `${project}-lb`], list = `same-${run}`;
		for (const [name, task] of [[a, "one"], [b, "two"], [b, "three"]]) await call("/x/work-state", { project: name, list, fields: { task, status: "todo" } });
		await call("/x/work-state", { project: b, list, fields: { task: "two", status: "done" } });
		const { body } = await call(`/x/work-state?project=*&list=${list}`);
		expect(body.project).toBeNull();
		expect(body.lists.map((l: any) => [l.project, l.list, l.items.map((i: any) => i.task)])).toEqual([[b, list, ["three"]], [a, list, ["one"]]]);
		expect((await call(`/x/work-state?project=${a}`)).body.lists[0].project).toBeUndefined();
		expect((await call("/x/work-state", { project: "*", list, fields: { task: "x" } })).status).toBe(400);
	});

	test("an item of a list gets another text, and keeps the rest", async () => {
		const mine = `${project}-edit`, list = "l", put = (fields: object) => call("/x/work-state", { project: mine, list, fields });
		for (const fields of [{ task: "Tset", status: "todo" }, { task: "Tset", status: "doing", due: "2999-01-31" }, { task: "Other", status: "todo" }]) await put(fields);
		const edit = (body: object) => call("/x/work-state/rename", { project: mine, list, ...body });
		const { status, body } = await edit({ task: "Tset", to: " Test " });
		expect(status).toBe(200);
		expect(body).toMatchObject({ task: "Tset", to: "Test" });
		expect(body.lists[0].items.map((i: any) => [i.task, i.status, i.due])).toEqual([["Test", "doing", "2999-01-31"], ["Other", "todo", undefined]]);
		expect((await edit({ task: "Test", to: "Other" })).status).toBe(400);
		expect((await edit({ task: "Tset", to: "x" })).status).toBe(404);
		expect((await edit({ task: "Test", to: " " })).status).toBe(400);
		expect((await edit({ project: "*", task: "Test", to: "x" })).status).toBe(400);
	});

	test("an item moves to another list, and a list gets another name", async () => {
		const mine = `${project}-move`, put = (list: string, fields: object) => call("/x/work-state", { project: mine, list, fields });
		for (const fields of [{ task: "one", status: "todo", due: "2999-01-31" }, { task: "one", status: "doing" }, { task: "two", status: "todo" }, { note: "state" }]) await put("a", fields);
		const move = (body: object) => call("/x/work-state/move", { project: mine, ...body });
		const lists = async () => (await call(`/x/work-state?project=${mine}`)).body.lists.map((l: any) => [l.list, l.items.map((i: any) => [i.task, i.status, i.due])]).sort();
		const { status, body } = await move({ list: "a", task: "one", to: "b" });
		expect([status, body.entries, body.lists[0].list]).toEqual([200, 2, "b"]);
		expect(await lists()).toEqual([["a", [["two", "todo", undefined]]], ["b", [["one", "doing", "2999-01-31"]]]]);
		await put("a", { task: "one", status: "todo" });
		expect((await move({ list: "a", task: "one", to: "b" })).body.error).toContain("already has an item");
		expect((await move({ list: "a", to: "b" })).body.error).toContain("exists already");
		expect((await move({ list: "a", to: "a" })).status).toBe(400);
		expect((await move({ list: "a", task: "none", to: "b" })).status).toBe(404);
		expect((await move({ list: "none", to: "c" })).status).toBe(404);
		expect((await move({ project: "*", list: "a", to: "c" })).status).toBe(400);
		expect((await move({ list: "a", to: "c" })).body).toMatchObject({ entries: 3, lists: [{ list: "c", state: { note: "state" } }] });
		expect((await lists()).map((l: any) => l[0])).toEqual(["b", "c"]);
	});

	test("recap names the files that each session changed on each day", async () => {
		const mine = `${project}-recap-files`, cwd = `/home/u/${mine}`;
		const at = (n: number, ts: string, over = {}) => event(7800 + n, { project: mine, session_id: `recap-files-${run}`, ts, cwd, ...over });
		const edit = (n: number, ts: string, path: string) => at(n, ts, { kind: "tool", tool: "Edit", text: JSON.stringify({ file_path: `${cwd}/${path}` }) });
		await call("/x/ingest", { events: [at(0, "2026-03-01T10:00:00Z"), edit(1, "2026-03-01T10:01:00Z", "a.ts"), edit(2, "2026-03-01T10:02:00Z", "b.ts"), edit(3, "2026-03-01T10:03:00Z", "a.ts"),
			at(4, "2026-03-02T10:00:00Z"), ...Array.from({ length: 12 }, (_, n) => edit(10 + n, `2026-03-02T10:${10 + n}:00Z`, `f${n}.ts`)), at(30, "2026-03-03T10:00:00Z")] });
		const { body } = await call(`/x/recap?project=${mine}&since=2026-03-01`);
		expect(body.files_truncated).toBe(false);
		expect(body.entries.map((e: any) => [e.day, e.files_changed, e.files.slice(0, 2), e.files.length])).toEqual(
			[["2026-03-03", 0, [], 0], ["2026-03-02", 12, ["f11.ts", "f10.ts"], 10], ["2026-03-01", 2, ["a.ts", "b.ts"], 2]]);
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

	test("work in a private folder is not stored, by whichever way it comes", async () => {
		const id = `private-${run}`, of = (n: number, cwd: string | null) => event(n, { project: id, session_id: id, cwd });
		expect((await call("/x/ingest", { events: [of(401, "/home/u/work/secret/api")] })).body).toEqual({ inserted: 1 });
		const set = await call("/x/private", { folders: ["work/secret"] });
		try {
			expect(set.body.folders).toEqual(["work/secret"]);
			// An earlier run on the same database may have left its own.
			expect(set.body.stored_sessions.filter((s: string) => s.endsWith(run))).toEqual([id]);
			expect((await call("/x/ingest", { events: [of(402, "/Users/x/Work/secret"), of(403, "/home/u/work/other"), of(404, null)] })).body).toEqual({ inserted: 2, private: 1 });
			expect((await call("/x/ingest", { events: [of(405, null)], cwd: "/home/u/work/secret" })).body).toEqual({ inserted: 0, private: 1 });
			expect((await call("/x/work-state", { project: "secret", cwd: "/home/u/work/secret", list: "l", fields: { a: 1 } })).status).toBe(400);
			expect((await call("/x/work-state", { project: id, from: "/home/u/work/secret", list: "l", fields: { a: 1 } })).status).toBe(400);
			for (const folders of ["x", ["../a"], [""], ["/"], [1]]) expect((await call("/x/private", { folders })).status).toBe(400);
		} finally { await call("/x/private", { folders: [] }); }
		expect((await call("/x/ingest", { events: [of(402, "/Users/x/Work/secret")] })).body).toEqual({ inserted: 1 });
	});

	test("the first characters of a session id are enough when only one session fits", async () => {
		const mine = `${project}-ids`, id = `pre%_${run}`;
		await call("/x/ingest", { events: [event(800, { project: mine, session_id: `${id}-a1` }), event(801, { project: mine, session_id: `${id}-b1` }), event(802, { project: mine, session_id: `${id}-b` })] });
		const found = async (given: string) => { const { status, body } = await call(`/x/session?${new URLSearchParams({ id: given })}`); return body.session?.session_id ?? status; };
		expect(await found(`${id}-a`)).toBe(`${id}-a1`);
		expect((await call(`/x/session?${new URLSearchParams({ id: `${id}-a` })}`)).body.events).toHaveLength(1);
		expect(await found(`${id}-b`)).toBe(`${id}-b`);
		expect(await found(id)).toBe(400);
		expect(await found("pre")).toBe(404);
		expect(await found(`pre__${run}`)).toBe(404);
	});

	test("a project can be renamed, also to one that exists", async () => {
		const [old, now] = [`${project}-old`, `${project}-now`];
		await call("/x/ingest", { events: [event(700, { project: old, session_id: `ren-${run}` }), event(701, { project: old, session_id: `ren-${run}` })] });
		await call("/x/work-state", { project: old, list: "release", fields: { task: "ship" } });
		const rename = (more = {}) => call("/x/projects/rename", { project: old, to: now, ...more });
		const counts = { project: old, to: now, sessions: 1, events: 2, list_entries: 1, merged: false };
		expect((await rename({ dry_run: true })).body).toEqual({ ...counts, dry_run: true });
		expect((await call(`/x/context?project=${old}`)).body.sessions).toHaveLength(1);
		expect((await rename()).body).toEqual({ ...counts, dry_run: false });
		expect((await call(`/x/context?project=${old}`)).body).toMatchObject({ sessions: [], work_state: [] });
		expect((await call(`/x/context?project=${now}`)).body).toMatchObject({ sessions: [{ events: 2 }], work_state: [{ list: "release" }] });
		expect((await call("/x/search", { query: "number700", project: now })).body.results).toHaveLength(1);
		expect(await rename()).toEqual({ status: 404, body: { error: "project not found" } });
		await call("/x/ingest", { events: [event(702, { project: old, session_id: `ren2-${run}` })] });
		expect((await rename()).body).toMatchObject({ sessions: 1, events: 1, merged: true });
		expect((await call(`/x/context?project=${now}`)).body.sessions).toHaveLength(2);
		for (const to of [old, "*", " ", undefined, 1]) expect((await rename({ to })).status).toBe(400);
		expect((await rename({ dry_run: "yes" })).status).toBe(400);
	});

	test("a pinned session is shown by its project, moves with it, and loses its pin when it is deleted", async () => {
		const mine = `${project}-pins`, id = (n: number) => `pin${n}-${run}`;
		const pinned = async (name = mine) => (await call(`/x/pins?project=${name}`)).body.pinned.map((s: any) => s.session_id);
		await call("/x/ingest", { events: [1, 2, 3].map((n) => event(900 + n, { project: mine, session_id: id(n) })) });
		await call("/x/ingest", { events: [event(904, { project: mine, session_id: id(4), kind: "tool", tool: "Bash" })] });
		expect((await call("/x/pins", { id: `pin1-${run.slice(0, 7)}` })).body).toEqual({ session_id: id(1), project: mine, pinned: true });
		for (const n of [2, 3, 1]) await call("/x/pins", { id: id(n) });
		expect(await pinned()).toEqual([id(1), id(3), id(2)]);
		expect((await call(`/x/context?project=${mine}&limit=1`)).body.pinned[0]).toMatchObject({ session_id: id(1), first_prompt: "event number901" });
		expect(await pinned(`${mine}-other`)).toEqual([]);
		// A note from an imported file is not recent work, but can be pinned.
		const file = { project: `${mine}-file`, session_id: `note:file:${run}`, client: "note" };
		await call("/x/ingest", { events: [event(905, file)] });
		expect((await call(`/x/context?project=${file.project}`)).body).toMatchObject({ sessions: [], pinned: [] });
		await call("/x/pins", { id: file.session_id });
		expect((await call(`/x/context?project=${file.project}`)).body).toMatchObject({ sessions: [], pinned: [{ session_id: file.session_id }] });
		await call("/x/pins", { id: file.session_id, pinned: false });
		// A pin with an end goes by itself, and a plain one has none again.
		const ends = async () => (await call(`/x/pins?project=${mine}`)).body.pinned.find((s: any) => s.session_id === id(1))?.until;
		const until = new Date(Date.now() + 1500).toISOString();
		expect(await ends()).toBeNull();
		expect((await call("/x/pins/until", { id: id(1), until })).body).toEqual({ session_id: id(1), project: mine, pinned: true, until });
		expect(Date.parse(await ends())).toBe(Date.parse(until));
		await Bun.sleep(1600);
		expect(await pinned()).toEqual([id(3), id(2)]);
		expect((await call(`/x/context?project=${mine}`)).body.pinned).toHaveLength(2);
		const old = `http://test/x/sessions?project=${mine}&before=2999-01-01&dry_run=true`;
		expect(await (await handleXm(sql, new Request(old, { method: "DELETE" }), "/x/sessions")).json()).toMatchObject({ pinned: 2, sessions: 2 });
		for (const wrong of [undefined, "soon", "2020-01-01", "1d"]) expect((await call("/x/pins/until", { id: id(1), until: wrong })).status).toBe(400);
		await call("/x/pins", { id: id(1) });
		expect(await ends()).toBeNull();
		expect(await pinned()).toEqual([id(1), id(3), id(2)]);
		for (const body of [{}, { id: id(1), pinned: "no" }, { id: id(4) }]) expect((await call("/x/pins", body)).status).toBe(400);
		expect((await call("/x/pins", { id: `none-${run}` })).status).toBe(404);
		expect((await call("/x/pins", { id: id(3), pinned: false })).body.pinned).toBe(false);
		await call("/x/projects/rename", { project: mine, to: `${mine}-new` });
		expect(await pinned(`${mine}-new`)).toEqual([id(1), id(2)]);
		const stored = async () => (await sql`SELECT value FROM xm.settings WHERE key = 'pinned_sessions'`)[0].value.filter((s: string) => s.endsWith(run));
		await handleXm(sql, new Request(`http://test/x/session?id=${id(1)}`, { method: "DELETE" }), "/x/session");
		expect(await stored()).toEqual([id(2)]);
		await handleXm(sql, new Request(`http://test/x/project?project=${mine}-new`, { method: "DELETE" }), "/x/project");
		expect(await stored()).toEqual([]);
	});

	test("a list and a whole project can be deleted, and nothing else goes with them", async () => {
		const gone = `${project}-gone`, kept = `${project}-kept`, of = (n: number, session: string, over = {}) => event(n, { project: gone, session_id: `${session}-${run}`, ...over });
		const events = [of(301, "x"), of(302, "x", { project: kept }), of(303, "y"), of(304, "z", { project: kept }), of(305, "z")];
		await call("/x/ingest", { events });
		for (const [name, list] of [[gone, "a"], [gone, "b"], [kept, "a"]]) await call("/x/work-state", { project: name, list, fields: { task: "t", status: "todo" } });
		const remove = async (path: string) => {
			const res = await handleXm(sql, new Request(`http://test${path}`, { method: "DELETE" }), path.split("?")[0]);
			return { status: res.status, body: await res.json() as any };
		};
		for (const wrong of ["/x/project", `/x/project?project=${gone}&dry_run=1`, `/x/work-state?project=${gone}`, "/x/work-state?list=a"]) expect((await remove(wrong)).status).toBe(400);
		for (const dry of ["&dry_run=true", ""]) expect((await remove(`/x/work-state?project=${gone}&list=a${dry}`)).body).toMatchObject({ entries: 1 });
		expect((await remove(`/x/work-state?project=${gone}&list=a`)).status).toBe(404);
		// Session x began here and went on in the other project: it goes as a whole. Session z began in the other one: it stays.
		const counts = { project: gone, sessions: 2, events: 3, list_entries: 1, other_sessions: [`z-${run}`] };
		expect((await remove(`/x/project?project=${gone}&dry_run=true`)).body).toEqual({ ...counts, dry_run: true });
		expect((await remove(`/x/project?project=${gone}`)).body).toEqual({ ...counts, dry_run: false });
		expect((await call("/x/ingest", { events })).body).toEqual({ inserted: 0 });
		expect((await call(`/x/sessions?project=${kept}`)).body.sessions).toMatchObject([{ session_id: `z-${run}`, events: 2 }]);
		expect((await call(`/x/work-state?project=${kept}`)).body.lists).toHaveLength(1);
		expect((await call(`/x/context?project=${gone}`)).body).toMatchObject({ sessions: [], work_state: [] });
		expect((await remove(`/x/project?project=${gone}-never`)).status).toBe(404);
	});

	test("context names the files that each recent session changed", async () => {
		const mine = `${project}-context`, cwd = `/home/u/${mine}`, of = (n: number, session: string, over = {}) => event(8300 + n, { project: mine, session_id: `${session}-${run}`, cwd, ...over });
		const edit = (n: number, path: string) => of(n, "edits", { kind: "tool", tool: "Write", text: JSON.stringify({ file_path: `${cwd}/${path}` }) });
		await call("/x/ingest", { events: [of(1, "edits"), ...Array.from({ length: 12 }, (_, n) => edit(10 + n, `f${n}.ts`)), edit(30, "f3.ts"), of(40, "talk")] });
		const { sessions } = (await call(`/x/context?project=${mine}`)).body;
		expect(sessions.map((s: any) => [s.session_id, s.files_changed, s.files.length])).toEqual([[`talk-${run}`, 0, 0], [`edits-${run}`, 12, 10]]);
		expect(sessions[1].files.slice(0, 2)).toEqual(["f3.ts", "f11.ts"]);
	});

	test("compact gives the space of deleted sessions back, and keeps the rest", async () => {
		const mine = `${project}-compact`, of = (n: number, session: string, text: string) => event(8400 + n, { project: mine, session_id: `${session}-${run}`, text });
		await call("/x/ingest", { events: [of(0, "kept", "still here"), ...Array.from({ length: 60 }, (_, n) => of(1 + n, "gone", Array.from({ length: 1500 }, () => Math.random().toString(36).slice(2)).join(" ")))] });
		await handleXm(sql, new Request(`http://test/x/session?id=gone-${run}`, { method: "DELETE" }), "/x/session");
		const { status, body } = await call("/x/compact", {});
		expect(status).toBe(200);
		expect(body.bytes_after).toBeLessThan(body.bytes_before);
		expect((await call(`/x/sessions?project=${mine}`)).body.sessions.map((s: any) => s.session_id)).toEqual([`kept-${run}`]);
	});

	test("a machine can be renamed, also to one that has work", async () => {
		const [old, now, other] = [`old-${run}`, `now-${run}`, `other-${run}`], mine = `${project}-machines`;
		await call("/x/ingest", { events: [event(8201, { project: mine, session_id: `m1-${run}`, machine: old }), event(8202, { project: mine, session_id: `m2-${run}`, machine: other })] });
		await call("/x/work-state", { project: mine, list: "l", machine: old, fields: { task: "t" } });
		const rename = (machine: string, to: string, more = {}) => call("/x/machines/rename", { machine, to, ...more });
		const names = async () => (await call("/x/machines")).body.machines.map((m: any) => m.machine).filter((m: string) => m.endsWith(run)).sort();
		const counts = { machine: old, to: now, sessions: 1, events: 1, list_entries: 1, merged: false };
		expect((await rename(old, now, { dry_run: true })).body).toEqual({ ...counts, dry_run: true });
		expect(await names()).toEqual([old, other].sort());
		expect((await rename(old, now)).body).toEqual({ ...counts, dry_run: false });
		expect((await rename(other, now)).body).toMatchObject({ merged: true, sessions: 1 });
		expect(await names()).toEqual([now]);
		expect((await call(`/x/sessions?project=${mine}&machine=${now}`)).body.sessions).toHaveLength(2);
		expect((await rename(old, now)).status).toBe(404);
		for (const [from, to] of [["", now], [now, ""], [now, now]] as const) expect((await rename(from, to)).status).toBe(400);
	});

	test("old sessions are deleted by their last event, except pinned ones, and do not come back", async () => {
		const mine = `${project}-old-ones`, of = (n: number, session: string, ts: string, over = {}) => event(8100 + n, { project: mine, session_id: `${session}-${run}`, ts, ...over });
		const events = [of(1, "old", "2025-01-01T00:00:00Z"), of(2, "old", "2025-01-02T00:00:00Z"), of(3, "went-on", "2025-01-01T00:00:00Z"), of(4, "went-on", "2026-06-01T00:00:00Z"),
			of(5, "pin", "2025-01-01T00:00:00Z"), of(6, "box", "2025-01-01T00:00:00Z", { machine: "box" }), of(7, "beside", "2025-01-01T00:00:00Z", { project: `${mine}-2` }), of(8, "note", "2025-01-01T00:00:00Z", { client: "note" })];
		await call("/x/ingest", { events });
		await call("/x/pins", { id: `pin-${run}` });
		const remove = async (query: string) => {
			const res = await handleXm(sql, new Request(`http://test/x/sessions?${query}`, { method: "DELETE" }), "/x/sessions");
			return { status: res.status, body: await res.json() as any };
		};
		const left = async () => (await call(`/x/sessions?project=${mine}`)).body.sessions.map((s: any) => s.session_id.replace(`-${run}`, "")).sort();
		for (const wrong of ["", `project=${mine}`, "before=2026-01-01", `project=${mine}&before=soon`]) expect((await remove(wrong)).status).toBe(400);
		const counts = { project: mine, before: "2026-01-01T00:00:00.000Z", sessions: 2, events: 3, pinned: 1, notes: 1 };
		expect((await remove(`project=${mine}&before=2026-01-01&dry_run=true`)).body).toEqual({ ...counts, dry_run: true });
		expect(await left()).toEqual(["box", "note", "old", "pin", "went-on"]);
		expect((await remove(`project=${mine}&before=2026-01-01&machine=box`)).body).toMatchObject({ sessions: 1, pinned: 0 });
		expect((await remove(`project=${mine}&before=2026-01-01`)).body).toEqual({ ...counts, sessions: 1, events: 2, dry_run: false });
		expect(await left()).toEqual(["note", "pin", "went-on"]);
		expect((await remove(`project=${mine}&before=2026-01-01&client=note`)).body).toMatchObject({ sessions: 1, notes: 0 });
		expect(await left()).toEqual(["pin", "went-on"]);
		expect((await call("/x/ingest", { events })).body).toEqual({ inserted: 0 });
		expect((await call(`/x/sessions?project=${mine}-2`)).body.sessions).toHaveLength(1);
		expect((await remove("project=*&before=2000-01-01&dry_run=true")).body).toMatchObject({ project: null, sessions: 0 });
		await call("/x/pins", { id: `pin-${run}`, pinned: false });
	});

	test("only sessions that are stored for the first time get the tags of their project", async () => {
		const mine = `tags-${run}`, event = (session: string, n: number) => ({ uuid: `${session}-${run}-${n}`, session_id: `${session}-${run}`, project: mine, ts: `2026-01-01T00:0${n}:00Z`, kind: "prompt", text: `t ${n}`, machine: "m" });
		await call("/x/ingest", { events: [event("tag-old", 1)] });
		expect((await call("/x/project/tags", { project: mine, add: ["acme", "two"] })).body).toEqual({ project: mine, tags: ["acme", "two"] });
		await call("/x/ingest", { events: [event("tag-old", 2), event("tag-new", 1), event("tag-new", 2)] });
		const sessions = (await call(`/x/sessions?project=${mine}`)).body.sessions.map((s: any) => [s.session_id, s.tags, s.events]).sort();
		expect(sessions).toEqual([[`tag-new-${run}`, ["acme", "two"], 4], [`tag-old-${run}`, [], 2]]);
		expect((await call("/x/project/tags", { project: mine, remove: true })).body.tags).toEqual([]);
	});

	test("files, commands, code, links, prompts and counts of the sessions with one tag", async () => {
		const mine = `onetag-${run}`, tag = "acme";
		const events = ["a", "b"].flatMap((s) => [
			["p1", "prompt", null, "again"], ["p2", "prompt", null, "again"],
			["e", "tool", "Write", JSON.stringify({ file_path: `/w/${s}/shared.ts`, content: "x" })], ["c", "tool", "Bash", JSON.stringify({ command: `make ${s}` })],
			["r", "reply", null, `See https://${s}.test/page\n\`\`\`ts\nlet ${s}\n\`\`\``],
		].map(([n, kind, tool, text]) => ({ uuid: `${mine}-${s}-${n}`, session_id: `${mine}-${s}`, project: mine, ts: "2026-01-01T00:00:00Z", kind, tool, text, machine: "m" })));
		await call("/x/ingest", { events });
		await call("/x/session/tag", { id: `${mine}-a`, add: [tag] });
		const get = async (path: string) => (await call(`/x/${path}${path.includes("?") ? "&" : "?"}project=${mine}&tag=%23Acme`)).body;
		const session_id = `${mine}-a`;
		expect(await get("files")).toMatchObject({ tag, total: 1, files: [{ session_id }] });
		expect(await get("file?path=shared.ts")).toMatchObject({ tag, sessions: [{ session_id }] });
		expect((await get("file?path=shared.ts")).sessions).toHaveLength(1);
		expect(await get("commands")).toMatchObject({ tag, total: 1, commands: [{ command: "make a" }] });
		expect(await get("code")).toMatchObject({ tag, total: 1, blocks: [{ code: "let a" }] });
		expect(await get("links")).toMatchObject({ tag, total: 1, links: [{ url: "https://a.test/page" }] });
		expect(await get("prompts")).toMatchObject({ tag, total: 1, prompts: [{ times: 2, sessions: 1 }] });
		expect(await get("stats?since=2025-12-01")).toMatchObject({ tag, totals: { sessions: 1, prompts: 2 } });
		expect((await call(`/x/prompts?project=${mine}`)).body).toMatchObject({ prompts: [{ times: 4, sessions: 2 }] });
		for (const path of ["files", "file?path=a.ts", "commands", "code", "links", "prompts", "stats"]) expect((await call(`/x/${path}${path.includes("?") ? "&" : "?"}tag=two%20words`)).status).toBe(400);
	});

	test("a name and tags of a session are no events of work in counts and lists", async () => {
		const mine = `about-${run}`;
		await call("/x/ingest", { events: [{ uuid: `${mine}-1`, session_id: mine, project: mine, ts: new Date(Date.now() - 60_000).toISOString(), kind: "tool", tool: "Bash", text: "ls", machine: "m" }] });
		await call("/x/session/tag", { id: mine, add: ["acme"] });
		await call("/x/session/name", { id: mine, name: "a name" });
		expect((await call(`/x/stats?project=${mine}`)).body).toMatchObject({ totals: { events: 1, sessions: 1 }, tools: [{ tool: "Bash", calls: 1 }], projects: [{ events: 1 }] });
		expect((await call(`/x/stats?project=${mine}`)).body.tools).toHaveLength(1);
		expect((await call(`/x/events?project=${mine}`)).body.events.map((e: any) => e.uuid)).toEqual([`${mine}-1`]);
	});

	test("the sessions with a tag are deleted together, and do not come back", async () => {
		const mine = `deltag-${run}`, events = ["a", "b", "c"].map((s) => ({ uuid: `${mine}-${s}`, session_id: `${mine}-${s}`, project: s === "b" ? `${mine}-2` : mine, ts: "2026-01-01T00:00:00Z", kind: "prompt", text: s, machine: "m" }));
		await call("/x/ingest", { events });
		const tag = `t${run}`.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 50);
		for (const s of ["a", "b"]) await call("/x/session/tag", { id: `${mine}-${s}`, add: [tag] });
		await call("/x/pins", { id: `${mine}-a` });
		const remove = async (query: string) => {
			const res = await handleXm(sql, new Request(`http://test/x/tag?${query}`, { method: "DELETE" }), "/x/tag");
			return { status: res.status, body: await res.json() as any };
		};
		for (const wrong of ["", "tag=", "tag=two words", `tag=${tag}&dry_run=yes`]) expect((await remove(wrong)).status).toBe(400);
		expect((await remove(`tag=${tag}x`)).status).toBe(404);
		expect((await remove(`tag=%23${tag}&dry_run=true`)).body).toEqual({ tag, project: null, sessions: 2, events: 4, projects: [mine, `${mine}-2`], dry_run: true });
		expect((await remove(`tag=${tag}&project=${mine}-2`)).body).toMatchObject({ sessions: 1, projects: [`${mine}-2`] });
		expect((await remove(`tag=${tag}`)).body).toMatchObject({ sessions: 1, events: 2, dry_run: false });
		expect((await call("/x/ingest", { events })).body).toEqual({ inserted: 0 });
		expect((await call(`/x/sessions?project=${mine}`)).body.sessions.map((s: any) => s.session_id)).toEqual([`${mine}-c`]);
		expect((await call(`/x/pins?project=${mine}`)).body.pinned).toEqual([]);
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
