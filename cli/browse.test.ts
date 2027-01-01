import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBrowse } from "./browse";

const EVIL = `<script>alert(1)</script> & "x" '`;
const session = { session_id: "s1", project: "shop", machine: "mac", client: "codex", first_ts: "2026-01-01T10:00:00Z", last_ts: "2026-01-01T10:20:00Z", events: 3, first_prompt: EVIL, last_reply: "done", tokens: { input: 1234, output: 56, cache_read: 0, cache_write: 0, models: [EVIL], per_model: [{ model: EVIL, input: 1234, output: 56, cache_read: 0, cache_write: 0 }] } };
const event = { uuid: "e:1", ts: session.first_ts, kind: "prompt", tool: null, text: EVIL };
const dir = mkdtempSync(join(tmpdir(), "xm-browse-")), prices = join(dir, "prices.json");
const asked: { path: string; body: any }[] = [];
let memory: ReturnType<typeof Bun.serve>, app: ReturnType<typeof startBrowse>, cookie = "";
const origin = () => new URL(app.url).origin;
const read = (path: string, headers: Record<string, string> = { cookie }) => fetch(origin() + path, { headers, redirect: "manual" });

beforeAll(() => {
	memory = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, async fetch(req) {
		const { pathname, search } = new URL(req.url);
		asked.push({ path: pathname + search, body: req.method === "POST" ? await req.json() : null });
		if (pathname === "/x/projects") return Response.json({ projects: [{ project: "shop", sessions: 3, last_ts: session.last_ts }, { project: EVIL, sessions: 1, last_ts: session.last_ts }] });
		if (pathname === "/x/tags") return Response.json({ tags: [{ tag: "release", sessions: 2 }, { tag: EVIL, sessions: 1 }] });
		if (pathname === "/x/search" && asked.at(-1)!.body.client === "note" || pathname === "/x/search" && asked.at(-1)!.body.query === "absent") return Response.json({ results: [] });
		if (pathname === "/x/events") return Response.json({ events: [{ ...event, session_id: "note:1", project: "shop", machine: "mac", text: "older" }, { ...event, session_id: "note:2", project: EVIL, machine: "mac", text: `\n${EVIL}` }] });
		if (pathname === "/x/pins") return Response.json({ pinned: [{ ...session, until: "2030-01-01T10:00:00Z" }, { ...session, session_id: "s2", first_prompt: "keep", until: null }] });
		if (search.includes("query=slow")) await Bun.sleep(14_000);
		if (pathname === "/x/prompts") return Response.json(search.includes("query=none") ? { total: 0, prompts: [] } : { total: 70, prompts: [{ prompt: EVIL, times: 4, sessions: 3, projects: 2, last_ts: session.last_ts, project: EVIL, machine: "mac", session_id: "s1", event: "e:2" }] });
		if (pathname === "/x/search" && asked.at(-1)!.body.query === "nothing") return Response.json({ results: [], try: "noth*" });
		const given = new URLSearchParams(search);
		if (pathname === "/x/search") return Response.json({ results: [{ ...event, ...session, uuid: "e:1", text: EVIL, matches: asked.at(-1)!.body.per ? 7 : undefined }] });
		if (pathname === "/x/sessions") return Response.json({ sessions: [{ ...session, tags: ["release", EVIL] }, { ...session, session_id: "s2", first_prompt: " " }] });
		if (pathname === "/x/context") return Response.json({ work_state: [{ list: "todo", items: [{ task: EVIL }] }] });
		if (pathname === "/x/work-state") return Response.json({ lists: [{ project: EVIL, list: EVIL, state: {}, items: [{ task: EVIL }] }, { project: "shop", list: "release", state: {}, items: [{ task: "tag it", status: "doing" }, { task: "pay", due: "2020-01-31" }] }] });
		if (pathname === "/x/recap") return Response.json({ tag: given.get("tag") ?? undefined, until: given.get("until"), truncated: false, entries: [{ ...session, day: "2026-01-01", prompts: 1, files_changed: 2, files: ["a", "b"] }, { ...session, session_id: "s2", day: "2025-12-31", prompts: 2 }] });
		if (pathname === "/x/files") return Response.json({ total: 140, truncated: true, files: [{ path: "src/a.ts", project: "shop", changes: 1, sessions: 2, last_ts: session.last_ts, event: "e:1" }, { path: EVIL, project: EVIL, changes: 3, sessions: 1, last_ts: session.last_ts, event: "e:2" }] });
		if (pathname === "/x/commands") return Response.json(search.includes("query=none") ? { total: 0, truncated: false, commands: [] } : { total: 140, truncated: true, commands: [{ command: `cat <<E\n${EVIL}\nE`, project: EVIL, runs: 3, sessions: 1, last_ts: session.last_ts, machine: "mac", session_id: "s1", event: "e:2" }] });
		if (pathname === "/x/related") return Response.json(search.includes("id=s2") ? { session: "s2", project: "shop", files_changed: 0, total: 0, truncated: false, sessions: [] } : { session: "s1", project: EVIL, files_changed: 3, total: 1, truncated: true, sessions: [{ ...session, session_id: "s3", files_shared: 3, files: ["src/a.ts", EVIL] }] });
		if (pathname === "/x/hours") return Response.json({ tag: given.get("tag") ?? undefined, since: given.get("since"), projects: [{ project: "shop", seconds: 5400 }, { project: EVIL, seconds: 0 }], seconds: 5400, pause_minutes: 15, days: [{ day: "2026-01-01", seconds: 4800 }] });
		if (pathname === "/x/code") return Response.json(search.includes("query=none") ? { total: 0, truncated: false, blocks: [] } : { total: 90, truncated: true, blocks: [{ language: "html", code: `\n${EVIL}`, project: EVIL, times: 2, last_ts: session.last_ts, machine: "mac", event: "e:2" }, { language: null, code: "x", project: "shop", times: 1, last_ts: session.last_ts, machine: "mac", event: "e:3" }] });
		if (pathname === "/x/links") return Response.json({ total: 2, truncated: true, links: [{ url: `https://a.example/?x=${EVIL}`, project: EVIL, times: 2, sessions: 1, last_ts: session.last_ts, event: "e:2" }, { url: "javascript://a/%0aalert(1)", project: "shop", times: 1, sessions: 1, last_ts: session.last_ts, event: "e:3" }] });
		if (pathname === "/x/stats") return Response.json({ totals: { sessions: 1200, prompts: 3, events: 9 }, day_count: 40, days: [{ day: "2026-01-02", sessions: 2, prompts: 4, events: 9 }], projects: [{ project: EVIL, sessions: 1, events: 2 }], machines: [{ machine: EVIL, sessions: 1, events: 2 }], clients: [{ client: EVIL, sessions: 1, events: 2 }], tools: [{ tool: EVIL, calls: 4 }] });
		if (pathname === "/x/tokens") {
			const sum = { sessions: 2, input: 1234, output: 56, cache_read: 7_890_000, cache_write: 0 };
			return search.includes("project=old") ? Response.json({ error: "not found" }, { status: 404 }) : Response.json({ totals: sum, day_count: 1, days: [{ ...sum, day: "2026-01-02" }], models: [{ ...sum, model: EVIL }], tags: [{ ...sum, tag: EVIL, models: [{ ...sum, model: EVIL }] }], projects: [{ ...sum, project: EVIL }], clients: [{ ...sum, client: EVIL }], machines: [], sessions: [{ ...sum, session_id: "s1", project: EVIL, client: null, last_ts: session.last_ts, first_prompt: EVIL }] });
		}
		if (pathname === "/x/space") return Response.json({ database_bytes: 3e6, text_bytes: 1e6, projects: [{ project: EVIL, bytes: 1e6, sessions: 2 }], clients: [{ client: null, bytes: 1e6, sessions: 2 }], kinds: [{ kind: "tool", bytes: 1e6 }], largest: [{ ...session, bytes: 9e5 }] });
		if (pathname === "/x/when") return Response.json(search.includes("query=none") ? { matches: 0, project: null } : { project: null, unit: "month", matches: 5, sessions: 3, first: { ts: session.first_ts, session_id: "s1", project: EVIL }, last: { ts: session.last_ts, session_id: "s2", project: "shop" }, periods: [{ start: "2025-11-01", matches: 4, sessions: 2 }, { start: "2026-01-01", matches: 1, sessions: 1 }], projects: [{ project: EVIL, matches: 4, sessions: 2 }, { project: "shop", matches: 1, sessions: 1 }] });
		if (pathname === "/x/file") return Response.json({ truncated: false, sessions: [{ ...session, calls: 4, changes: 2, event: "e:1" }, { ...session, calls: 1, changes: 0, event: "e:2" }] });
		if (search.includes("id=diff")) {
			const edit = (uuid: string, file_path: string, old_string: string, new_string: string) => { const text = JSON.stringify({ file_path, old_string, new_string }); return { ...event, uuid, kind: "tool", tool: "Edit", text, length: text.length }; };
			return Response.json({ session: { ...session, cwd: "/w/shop" }, total: 2, offset: 0, next_offset: null, events: [edit("e:7", "/w/shop/src/a.ts", `same\n${EVIL}`, "same\nnew"), edit("e:8", "/w/shop/b.ts", "", "b")] });
		}
		if (search.includes("kind=tool") && search.includes("id=s1") && search.includes("limit=200")) {
			const write = JSON.stringify({ file_path: "/w/shop/src/a.ts", content: `\n${EVIL}\nend\n` });
			return Response.json({ session: { ...session, cwd: "/w/shop" }, total: 1, offset: 0, next_offset: null, events: [{ ...event, kind: "tool", tool: "Write", text: write, length: write.length }] });
		}
		if (search.includes("id=none")) return Response.json({ error: "session not found" }, { status: 404 });
		if (search.includes("id=broken")) return new Response("oops", { status: 500 });
		return Response.json({ session, total: 120, offset: 50, next_offset: 100, events: [event, { ...event, uuid: "e:2", kind: "tool", tool: EVIL }] });
	} });
});
afterAll(async () => { await memory.stop(true); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
	await app?.stop();
	app = startBrowse({ url: `http://127.0.0.1:${memory.port}`, token: "secret-token" }, 0, prices);
	const first = await fetch(app.url, { redirect: "manual" });
	expect(first.status).toBe(303);
	expect(first.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
	cookie = first.headers.get("set-cookie")!.split(";")[0];
	asked.length = 0;
});

test("only the browser that opened the address gets in, and only once", async () => {
	expect((await fetch(app.url, { redirect: "manual" })).status).toBe(403);
	for (const headers of [{}, { cookie: `${cookie}0` }, { cookie: cookie.replace(/=.*/, "=") }, { cookie, host: "evil.example" }]) expect((await read("/", headers as Record<string, string>)).status).toBe(403);
	expect((await fetch(origin(), { method: "POST", headers: { cookie } })).status).toBe(405);
	expect(asked).toEqual([]);
	expect((await read("/")).status).toBe(200);
});
test("stored text never becomes markup, and no page holds a script or the token", async () => {
	for (const path of ["/", "/?project=shop", `/?tag=${encodeURIComponent(EVIL)}&exact=true&q=x`, `/?tag=${encodeURIComponent(EVIL)}`, "/?q=tunnel&kind=tool&since=7d", `/?q=${encodeURIComponent(EVIL)}`, "/session?id=s1", "/session?around=e:1", "/changes?id=diff", `/changes?id=diff&path=${encodeURIComponent(EVIL)}`, "/days", "/report", `/report?during=last-year&tokens=true&rate=90&tag=${encodeURIComponent(EVIL)}`, `/report?rate=${encodeURIComponent(EVIL)}`, "/lists", "/files", "/files?session=s1", "/related?id=s1", "/projects", "/links", "/notes", `/notes?q=${encodeURIComponent(EVIL)}`, "/prompts", `/prompts?q=${encodeURIComponent(EVIL)}`, "/stats", "/space", "/when", `/when?q=${encodeURIComponent(EVIL)}`, "/brief", `/brief?q=${encodeURIComponent(EVIL)}`, "/code", `/code?q=${encodeURIComponent(EVIL)}&language=${encodeURIComponent(EVIL)}`, "/commands", `/commands?q=${encodeURIComponent(EVIL)}&sort=often`, `/commands?session=${encodeURIComponent(EVIL)}`, `/file?path=${encodeURIComponent(EVIL)}`, `/text?path=src/a.ts`, `/why?path=src/a.ts&line=${encodeURIComponent(EVIL)}`, "/why?path=src/a.ts&line=", `/why?path=${encodeURIComponent(EVIL)}&line=x`, `/text?path=${encodeURIComponent(EVIL)}`, "/nothing"]) {
		const page = await read(path), text = await page.text();
		expect(page.headers.get("content-security-policy")).toStartWith("default-src 'none'; style-src 'sha256-");
		expect(text).not.toContain("<script");
		expect(text).not.toContain("secret-token");
		expect(text).toMatch(/<html lang="en">[^]*<h1>/);
	}
});
test("search sends the filters, and a result opens at its place", async () => {
	const text = await (await read("/?q=tunnel&project=shop&kind=tool&since=7d")).text();
	expect(asked.find((a) => a.path === "/x/search")).toEqual({ path: "/x/search", body: { query: "tunnel", project: "shop", kind: "tool", since: "7d", limit: 50 } });
	expect(text).toContain('<option value="shop" selected>');
	expect(text).toContain('href="/session?around=e%3A1#hit"');
	expect(await (await read("/session?around=e:1")).text()).toContain('<section id="hit" class="hit">');
});
test("a long session has parts, and every link says something", async () => {
	const text = await (await read("/session?id=s1&offset=50")).text();
	expect(asked.at(-1)?.path).toBe("/x/session?id=s1&full=true&limit=50&offset=50");
	expect(text).toContain('<a href="/session?id=s1">Earlier</a>');
	expect(text).toContain("Tokens: 1.2k new input, 56 output, 0 from cache, 0 to cache (");
	expect(text).toContain('<a href="/session?id=s1&#38;offset=100">Later</a>');
	expect(await (await read("/")).text()).toContain('<a href="/session?id=s2">s2</a>');
});
test("days come in weeks of this machine's time, and lead to sessions and files", async () => {
	const text = await (await read("/days?project=shop&to=2026-01-02")).text();
	const sent = new URLSearchParams(asked.find((a) => a.path.startsWith("/x/recap"))!.path.split("?")[1]);
	expect([sent.get("since"), sent.get("until"), sent.get("project")]).toEqual([new Date(2025, 11, 27).toISOString(), new Date(2026, 0, 3).toISOString(), "shop"]);
	expect(text).toContain("<h1>Days from 2025-12-27 to 2026-01-02</h1>");
	expect(text).toContain('<h2>Thursday 2026-01-01</h2><p class="soft">1h 20m of work</p>');
	expect(text).toContain("<h2>Wednesday 2025-12-31</h2><ul>");
	expect(text).toContain("1h 30m of work. Pauses of more than 15 minutes are not counted.");
	expect(asked.find((a) => a.path.startsWith("/x/hours"))?.path.split("?")[1]).toBe(String(sent));
	expect(text).toContain('<a href="/days?project=shop&#38;to=2025-12-26">Earlier</a><a href="/days?project=shop&#38;to=2026-01-09">Later</a>');
	const hour = (minute: string) => `${String(new Date(session.first_ts).getHours()).padStart(2, "0")}:${minute}`;
	expect(text).toContain(`${hour("00")} to ${hour("20")}, shop, on mac (codex), 1 prompt`);
	expect(text).toContain('Changed <a href="/files?session=s1">2 files</a>');
	for (const to of ["", "?to=x", "?to=9999-01-01"]) expect(await (await read(`/days${to}`)).text()).not.toContain(">Later<");
});
test("the lists of every project are on one page", async () => {
	const text = await (await read("/lists")).text();
	expect(asked.map((a) => a.path)).toEqual(["/x/work-state?project=*"]);
	expect(text).toContain('<h2><a href="/?project=shop">shop</a></h2>');
	expect(text).toMatch(/todo: pay \(overdue since 2020-01-31\)[^]*doing: tag it/);
});
test("changed files lead to the sessions that changed them, and those to the change", async () => {
	const all = await (await read("/files?project=shop&since=7d")).text();
	expect(asked.map((a) => a.path)).toContain("/x/files?project=shop&since=7d&limit=100");
	expect(all).toContain("The latest 2 of 140 files");
	expect(all).toContain('<a href="/file?path=src%2Fa.ts&#38;project=shop">src/a.ts</a>');
	expect(all).toContain("1 change in 2 sessions");
	const one = await (await read("/files?session=s1&project=shop")).text();
	expect(asked.map((a) => a.path)).toContain("/x/files?session=s1&limit=100");
	expect(one).toContain('<a href="/session?id=s1">Back to the session</a>');
	const file = await (await read("/file?path=src/a.ts&project=shop")).text();
	expect(asked.at(-1)?.path).toBe("/x/file?path=src%2Fa.ts&project=shop&limit=100");
	expect(file).toContain('href="/session?around=e%3A1#hit"');
	expect(file).toContain("Changed it 2 times");
	expect(file).toContain("Named it in 1 call,");
});
test("what is missing or broken is said, with its status", async () => {
	const missing = await read("/session?id=none");
	expect(missing.status).toBe(404);
	expect(await missing.text()).toContain("session not found");
	expect((await read("/session?id=broken")).status).toBe(502);
	expect((await read("/nothing")).status).toBe(404);
});
test("the command prints the address on stderr, and Ctrl-C ends it well", async () => {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "browse", "--no-open"], { stdout: "pipe", stderr: "pipe",
		env: { ...process.env, XM_URL: `http://127.0.0.1:${memory.port}`, XM_TOKEN: "t" } });
	const said = proc.stderr.getReader();
	let text = "";
	while (!text.includes("Ctrl-C")) text += new TextDecoder().decode((await said.read()).value);
	expect((await fetch(text.match(/http:\S+/)![0])).status).toBe(403); // no cookie is kept here, so the page after the first answer is refused
	proc.kill("SIGINT");
	expect(await proc.exited).toBe(0);
	expect(await new Response(proc.stdout).text()).toBe("Stopped.\n");
	const wrong = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "browse", "--port", "x"], { stdout: "ignore", stderr: "ignore", env: { ...process.env, XM_URL: "http://127.0.0.1:1", XM_TOKEN: "t" } });
	expect(await wrong.exited).toBe(2);
}, 20_000);
test("the changes of a session are shown as a diff, all or of one file", async () => {
	const all = await (await read("/changes?id=diff")).text();
	expect(all).toContain("2 changes in 2 files, project shop");
	expect(all).toMatch(/<h2><a href="\/session\?around=e%3A7#hit">src\/a\.ts<\/a><\/h2>[^]*<pre> same\n<span class="del">-&#60;script&#62;[^<]*<\/span><span class="add">\+new<\/span><\/pre>/);
	const one = await (await read("/changes?id=diff&path=src/a.ts")).text();
	expect(one).toContain("1 change in 1 file");
	expect(one).not.toContain("b.ts");
	expect(await (await read("/session?id=s1")).text()).toContain('href="/changes?id=s1"');
	expect((await (await read("/file?path=src/a.ts")).text()).match(/href="\/changes\?id=s1&#38;path=src%2Fa\.ts"/g)).toHaveLength(1);
	expect((await read("/changes?id=none")).status).toBe(404);
});
test("a file leads to its text, put together from the changes", async () => {
	expect(await (await read("/file?path=src/a.ts&project=shop")).text()).toContain('<a href="/text?path=src%2Fa.ts&#38;project=shop">The text of the file');
	const found = await read("/text?path=src/a.ts&project=shop"), text = await found.text();
	expect(found.status).toBe(200);
	expect(asked.findLast((a) => a.path.startsWith("/x/file"))?.path).toBe("/x/file?path=src%2Fa.ts&changed=true&limit=100&project=shop");
	expect(text).toMatch(/mac:\/w\/shop\/src\/a\.ts, as of 2026-01-01 10:00[^]*<pre>\n\n&#60;script&#62;[^<]*\nend\n<\/pre>/);
	const none = await read("/text?path=src/b.ts");
	expect(none.status).toBe(404);
	expect(await none.text()).toContain("cannot be put together");
});
test("a line of a file leads to the session that wrote it", async () => {
	const write = JSON.stringify({ file_path: "/w/shop/src/a.ts", content: `one\n${EVIL}\n` }), at = (n: number) => `2026-01-01T10:0${n}:00Z`;
	const events = [{ ...event, uuid: "p", ts: at(1), text: `please ${EVIL}` }, { ...event, uuid: "w", ts: at(2), kind: "tool", tool: "Write", text: write }, { ...event, uuid: "r", ts: at(3), kind: "reply", text: "x".repeat(4000) }].map((e) => ({ ...e, length: e.text.length }));
	const own = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
		const { pathname, searchParams } = new URL(req.url);
		if (pathname === "/x/search") { asked.push({ path: pathname, body: await req.json() }); return Response.json({ results: (asked.at(-1)!.body.query === EVIL.trim()) ? [{ uuid: "w" }] : [] }); }
		const found = events.filter((e) => (searchParams.has("around") ? e.uuid === searchParams.get("around") : e.kind === searchParams.get("kind")));
		return Response.json({ session: { ...session, cwd: "/w/shop" }, events: found, total: found.length, next_offset: null });
	} });
	const other = startBrowse({ url: `http://127.0.0.1:${own.port}`, token: "t" });
	try {
		const first = await fetch(other.url, { redirect: "manual" }), headers = { cookie: first.headers.get("set-cookie")!.split(";")[0]! };
		const open = async (line: string) => fetch(`${new URL(other.url).origin}/why?${new URLSearchParams({ path: "src/a.ts", project: "shop", line })}`, { headers });
		const text = await (await open(`  ${EVIL}`)).text();
		expect(asked.at(-1)?.body).toMatchObject({ exact: true, kind: "tool", project: "shop" });
		expect(text).toMatch(/href="\/session\?around=w#hit">Written on [^]*shop, on mac \(codex\)[^]*around=p#hit">Asked<[^]*please &#60;script[^]*around=r#hit">Answered<[^]*x…<\/pre>/);
		expect(text).not.toContain("<script");
		expect(await (await open("no such line")).text()).toContain("No stored change added this line");
		expect((await open("}")).status).toBe(400);
	} finally { await other.stop(); await own.stop(true); }
	expect(await (await read("/file?path=src/a.ts&project=shop")).text()).toMatch(/<form action="\/why"><input type="hidden" name="path" value="src\/a\.ts"><input type="hidden" name="project" value="shop">/);
});
test("the commands that ran are shown in full, and lead to their last run", async () => {
	const all = await (await read("/commands?q=cat&project=shop&since=7d&sort=often")).text();
	expect(asked.map((a) => a.path)).toContain("/x/commands?query=cat&project=shop&since=7d&sort=often&limit=100");
	expect(all).toContain("The most often run 1 of 140 commands");
	expect(all).toContain('<option value="often" selected>');
	expect(all).toMatch(/<pre>\ncat &#60;&#60;E\n&#60;script&#62;[^<]*\nE<\/pre><p class="soft">3 runs in 1 session, [^<]*<a href="\/session\?around=e%3A2#hit">Last run on </);
	const one = await (await read("/commands?session=s1&project=shop")).text();
	expect(asked.map((a) => a.path)).toContain("/x/commands?session=s1&limit=100");
	expect(one).toContain('<input type="hidden" name="session" value="s1">');
	expect(one).not.toContain('id="project"');
	expect(await (await read("/commands?q=none")).text()).toContain("No command was run");
	expect(await (await read("/session?id=s1")).text()).toContain('href="/commands?session=s1"');
});
test("a session says how to go on with it, and leads to the ones that changed the same files", async () => {
	expect(await (await read("/session?id=s1")).text()).toMatch(/href="\/related\?id=s1"[^]*in a terminal on mac:<\/p><pre>\ncodex resume s1<\/pre>/);
	const some = await (await read("/related?id=s1")).text();
	expect(asked.at(-1)?.path).toBe("/x/related?id=s1&limit=50");
	expect(some).toMatch(/<h2>1 session<\/h2>[^]*href="\/session\?id=s3"[^]*3 files in common: <a href="\/file\?path=src%2Fa\.ts[^]*<\/a> and 1 more/);
	expect(await (await read("/related?id=s2")).text()).toContain("nothing to compare");
});
test("the code that was given is shown in full, and leads to its reply", async () => {
	const all = await (await read("/code?q=div&language=html&project=shop&since=7d")).text();
	expect(asked.map((a) => a.path)).toContain("/x/code?query=div&language=html&project=shop&since=7d&limit=50");
	expect(all).toContain("The latest 2 of 90 blocks");
	expect(all).toMatch(/html, [^<]*<a href="\/session\?around=e%3A2#hit">Given on <time[^>]*>[^<]*<\/time><\/a>, on mac, 2 times in all<\/p><pre>\n\n&#60;script/);
	expect(all).toContain("text, shop. ");
	expect(await (await read("/code?session=s1")).text()).toContain('<input type="hidden" name="session" value="s1">');
	expect(asked.map((a) => a.path)).toContain("/x/code?session=s1&limit=50");
	expect(await (await read("/code?q=none")).text()).toContain("No code was given");
	expect(await (await read("/session?id=s1")).text()).toContain('href="/code?session=s1"');
});
test("a search can keep to a tag, to the exact text and to an order, and offers a wider one", async () => {
	const text = await (await read("/?q=a.b(c)&tag=release&exact=true&sort=oldest")).text();
	expect(asked.find((a) => a.path === "/x/search")?.body).toEqual({ query: "a.b(c)", tag: "release", exact: true, sort: "oldest", limit: 50 });
	for (const part of ['<option value="release" selected>', '<option value="oldest" selected>', 'name="exact" value="true" checked>']) expect(text).toContain(part);
	asked.length = 0;
	await read("/?q=x&exact=true&sort=relevance");
	expect(asked.find((a) => a.path === "/x/search")?.body).toEqual({ query: "x", exact: true, limit: 50 });
	expect(await (await read("/?q=nothing&tag=release&since=7d")).text()).toContain('Nothing found</h2><p>Wider: <a href="/?q=noth*&#38;tag=release&#38;since=7d">noth*</a>');
	const tagged = await (await read("/?tag=release")).text();
	expect(asked.map((a) => a.path)).toContain("/x/sessions?tag=release&limit=50");
	expect(tagged).toContain("<h1>#release</h1>");
	expect(tagged).toContain('<a href="/?tag=release">#release</a>');
});
test("web addresses open in the browser only when they are of the web", async () => {
	const text = await (await read("/links?q=example&project=shop&since=7d")).text();
	expect(asked.map((a) => a.path)).toContain("/x/links?query=example&project=shop&since=7d&limit=100");
	expect(text).toContain("<h2>2 addresses</h2>");
	expect(text).toMatch(/<a href="https:\/\/a\.example\/\?x=&#60;script[^"]*" rel="noopener noreferrer">/);
	expect(text).toContain("<p>javascript://a/%0aalert(1)</p>");
	expect(text).not.toContain('href="javascript');
	expect(text).toContain('<a href="/session?around=e%3A2#hit">Last there on ');
	await read("/links?session=s1");
	expect(asked.map((a) => a.path)).toContain("/x/links?session=s1&limit=100");
	expect(await (await read("/session?id=s1")).text()).toContain('href="/links?session=s1"');
});
test("one page says where every project stands", async () => {
	const text = await (await read("/projects")).text();
	expect(text).toContain("<h2>2 projects</h2>");
	expect(text).toMatch(/<a href="\/\?project=shop">shop<\/a><\/p><p class="soft">\d+ days ago, 3 sessions, 2 open items \(1 overdue\)<\/p>\n<p dir="auto">Last: <a href="\/session\?id=s1">[^]*todo: pay \(overdue since 2020-01-31\)<\/p><p dir="auto">doing: tag it<\/p>/);
});
test("notes and pins are on one page, the newest note first", async () => {
	const text = await (await read("/notes?project=shop")).text();
	expect(asked.map((a) => a.path)).toEqual(expect.arrayContaining(["/x/pins?project=shop", "/x/events?project=shop&client=note&kind=prompt&limit=50"]));
	expect(text).toContain("<h2>Pinned, so every new session");
	expect(text.match(/pinned until <time/g)).toHaveLength(1);
	expect(text).toContain("<h2>2 notes</h2>");
	expect(text.indexOf("id=note%3A2")).toBeGreaterThan(0);
	expect(text.indexOf("id=note%3A2")).toBeLessThan(text.indexOf("id=note%3A1"));
	asked.length = 0;
	const found = await (await read("/notes?q=port")).text();
	expect(asked.find((a) => a.path === "/x/search")?.body).toEqual({ query: "port", client: "note", kind: "prompt", limit: 50 });
	expect(found).toContain("<h2>No note</h2>");
	expect(found).not.toContain("Pinned, so");
});
test("prompts that were given more than once lead to the last time", async () => {
	const text = await (await read("/prompts?q=test&project=shop&since=7d")).text();
	expect(asked.map((a) => a.path)).toContain("/x/prompts?query=test&project=shop&since=7d&limit=50");
	expect(text).toContain("<h2>The 1 most often asked of 70 prompts</h2>");
	expect(text).toContain('4 times in 3 sessions of 2 projects. <a href="/session?around=e%3A2#hit">Last asked on ');
	expect(await (await read("/prompts?q=none")).text()).toContain("Nothing was asked more than once");
});
test("a page that takes longer than 10 seconds still arrives", async () => {
	expect(await (await read("/prompts?q=slow")).text()).toContain("<h1>Repeated prompts</h1>");
}, 30_000);
test("past work about a subject becomes one text to copy, with the sessions it comes from", async () => {
	expect(await (await read("/brief")).text()).not.toContain("<textarea");
	asked.length = 0;
	const text = await (await read("/brief?q=the+tunnel&project=shop&since=7d")).text();
	expect(asked.filter((a) => a.path === "/x/search").map((a) => a.body)).toEqual(["prompt", "reply"].map((kind) => ({ query: "the tunnel", project: "shop", since: "7d", kind, sort: "relevance", limit: 50 })));
	expect(text).toContain('<label for="text">1 session about the tunnel</label>');
	expect(text).toMatch(/<textarea id="text" readonly[^>]*>\n# My past work about the tunnel\n/);
	expect(text).toContain('<li><p dir="auto"><a href="/session?id=s1">');
	expect(await (await read("/brief?q=absent&project=shop")).text()).toContain("Try fewer or other words, or every project.");
});
test("a session can be saved as a web page or as Markdown", async () => {
	expect(await (await read("/session?id=s1")).text()).toContain('<a href="/save?id=s1&#38;as=html">a web page</a> or <a href="/save?id=s1&#38;as=md">Markdown</a>');
	const page = await read("/save?id=diff&as=html"), markdown = await read("/save?id=diff&as=md");
	expect(page.headers.get("content-disposition")).toBe('attachment; filename="session-2026-01-01-s1.html"');
	expect(page.headers.get("cache-control")).toBe("no-store");
	const saved = await page.text();
	expect(saved).toStartWith("<!DOCTYPE html>");
	expect(saved).not.toContain("<script");
	expect(markdown.headers.get("content-disposition")).toEndWith('s1.md"');
	expect(markdown.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	expect(await markdown.text()).toContain("- Session: s1\n\n## Tool: Edit");
	expect((await read("/save?id=none&as=md")).status).toBe(404);
	expect((await read("/save?id=diff&as=md", {})).status).toBe(403);
});
test("a report of a time leads to its sessions, and can be saved", async () => {
	const text = await (await read("/report?project=shop&during=last-month&rate=90&tokens=true")).text(), sent = new URLSearchParams(asked.find((a) => a.path.startsWith("/x/recap"))!.path.split("?")[1]), now = new Date();
	expect([sent.get("since"), sent.get("until"), sent.get("project")]).toEqual([new Date(now.getFullYear(), now.getMonth() - 1).toISOString(), new Date(now.getFullYear(), now.getMonth()).toISOString(), "shop"]);
	expect(text).toContain('<option value="last-month" selected>');
	expect(text).toContain("1h 30m on 1 day, 135.00 at 90 an hour, 2 sessions");
	expect(text).toContain("AI models read 7.9M tokens and wrote 56.");
	expect(text).toContain('<a href="/session?id=s2">');
	expect(text).toContain('<a href="/report?project=shop&#38;during=last-month&#38;rate=90&#38;tokens=true&#38;as=html">Save as a web page</a>');
	const saved = await read("/report?project=shop&during=last-month&as=html"), markdown = await read("/report?during=last-month&as=md");
	expect(saved.headers.get("content-disposition")).toMatch(/^attachment; filename="report-\d{4}-\d\d-01-\d{4}-\d\d-\d\d\.html"$/);
	expect(await saved.text()).not.toMatch(/session\?id=|secret-token/);
	expect(markdown.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
	expect(await markdown.text()).toStartWith("# Work from ");
	expect((await read("/report?rate=much")).status).toBe(400);
	expect(await (await read("/report?during=someday")).text()).toContain("<h2>Work from ");
});
test("saved prices show what the AI models cost, where it is asked for", async () => {
	const part = "/report?project=shop&during=last-month";
	expect(await (await read(`${part}&cost=true`)).text()).not.toMatch(/name="cost"|, for \d/);
	writeFileSync(prices, JSON.stringify({ "<script>": { input: 1_000, output: 0, cache_read: 1 } }));
	try {
		const plain = await (await read(part)).text(), text = await (await read(`${part}&cost=true`)).text();
		expect(plain).toContain('name="cost" value="true">');
		expect(plain).not.toMatch(/, for \d/);
		expect(text).toContain('name="cost" value="true" checked>');
		expect(text).toContain("AI models read 7.9M tokens and wrote 56, for 9.12.");
		expect(text).toContain("cost=true&#38;as=html");
		expect(await (await read(`${part}&cost=true&as=md`)).text()).toContain(", for 9.12");
		expect(await (await read("/session?id=s1")).text()).toContain("Cost: 1.23 at your prices");
		const numbers = await (await read("/stats")).text();
		expect(numbers).toContain("At your prices they cost 9.12.");
		expect(numbers).toContain("<caption>Cost per model</caption>");
		for (const caption of ["Cost per tag", "Tokens per tag"]) expect(numbers).toContain(`<caption>${caption}</caption>`);
		expect(numbers).not.toContain("<script>");
		writeFileSync(prices, "{");
		const wrong = await read("/stats");
		expect([wrong.status, await wrong.text()]).toEqual([400, expect.stringContaining("is no JSON")]);
	} finally { rmSync(prices); }
});
test("numbers are tables with named rows, and a day leads to its work", async () => {
	const text = await (await read("/stats?project=shop&since=")).text();
	expect(asked.map((a) => a.path).find((p) => p.startsWith("/x/stats"))).toStartWith("/x/stats?project=shop&since=1970-01-01");
	expect(text).toContain("1,200 sessions, 3 prompts and 9 events");
	expect(text).toContain("<caption>The newest 1 of 40 days with work</caption>");
	expect(text).toContain('<th scope="row"><a href="/days?project=shop&#38;to=2026-01-02">2026-01-02</a><meter max="4" value="4" aria-hidden="true"></meter></th><td>2</td><td>4</td><td>9</td>');
	expect(text).toContain("2 sessions of AI tools that say how many tokens they used: 1,234 new input, 56 output, 7,890,000 read from the cache and 0 written to it.");
	expect(text).toContain("<caption>Tokens per model</caption>");
	expect(text).toContain('<meter max="56" value="56" aria-hidden="true"></meter></th><td>1.2k</td><td>56</td><td>7.9M</td><td>0</td>');
	expect(text).not.toContain("Tokens per project"); // one is chosen
	expect(text).toMatch(/Sessions with most output[\s\S]*<a href="\/session\?id=s1">/);
	const older = await read("/stats?project=old"); // a memory that does not count them
	expect(older.status).toBe(200);
	expect(await older.text()).not.toContain("Tokens");
	expect(await (await read("/stats")).text()).toContain("<caption>Tokens per project</caption>");
	expect(await (await read("/stats")).text()).toContain('<option value="30d" selected>');
	const space = await (await read("/space")).text();
	expect(space).toContain("The database takes 3.0 MB. The stored texts are 1.0 MB of it.");
	expect(space).toContain('<a href="/session?id=s1">');
});
test("one page says when something came up, also the months without it", async () => {
	expect(await (await read("/?q=tunnel&project=shop")).text()).toContain('<a href="/when?q=tunnel&#38;project=shop">When it came up</a>');
	const text = await (await read("/when?q=tunnel")).text();
	expect(text).toContain("<h2>5 matches in 3 sessions</h2>");
	expect(text).toContain('<th scope="row">2025-12<meter max="2" value="0" aria-hidden="true"></meter></th><td>0</td><td>0</td>');
	expect(text).toContain("First on <time");
	expect(await (await read("/when?q=none")).text()).toContain("<h2>Nothing found</h2>");
});
test("a search can show each session once", async () => {
	asked.length = 0;
	const text = await (await read("/?q=often&per=session")).text();
	expect(asked.find((a) => a.path === "/x/search")?.body).toEqual({ query: "often", per: "session", limit: 50 });
	expect(text).toContain('name="per" value="session" checked>');
	expect(text).toContain("<h2>1 session</h2>");
	expect(text).toContain('<a href="/session?id=s1">7 matches in this session</a>');
});
