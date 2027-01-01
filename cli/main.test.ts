import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { version } from "../package.json";
import { COMMANDS, GROUPS, suggest } from "./main";
import { redactStored } from "./redact";

const HIT = { uuid: "e:1", session_id: "s1", ts: "2026-01-01T10:20:00.000Z", kind: "tool", tool: "Bash", text: "ssh  tunnel", project: "p", machine: "mac" };
const requests: { path: string; body: any }[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	const { pathname, search } = new URL(req.url);
	requests.push({ path: pathname + search, body: req.method === "POST" ? await req.json() : null });
	if (req.headers.get("Authorization") !== "Bearer good") return Response.json({ error: "unauthorized" }, { status: 401 });
	if (pathname === "/x/projects") return Response.json({ error: "not found" }, { status: 404 });
	if (pathname === "/x/search") {
		const { session } = await requests.at(-1)!.body;
		if (session === "wide") return Response.json({ session: "w", results: [], try: "deploy*" });
		if (session === "typo") return Response.json({ session: "t", results: [], try: "search", respelled: { serach: "search" } });
		return Response.json(session === "full" ? { session: "full-id", results: [] } : { results: [HIT] });
	}
	if (pathname === "/x/session" && req.method === "DELETE") return Response.json({ deleted: "s1", events: 3 });
	if (pathname === "/x/sessions" && req.method === "DELETE") return Response.json({ project: null, before: "2026-01-02T03:04:05.000Z", sessions: 2, events: 5, pinned: 1, dry_run: search.includes("dry_run") });
	if (pathname === "/x/tag") return Response.json({ tag: "acme", project: null, sessions: 2, events: 5, projects: ["blog", "shop"], dry_run: search.includes("dry_run") });
	if (pathname === "/x/project") return Response.json({ project: "p", sessions: 2, events: 5, list_entries: 1, other_sessions: ["s9"], dry_run: search.includes("dry_run") });
	if (pathname === "/x/stats") return Response.json({ since: "2026-01-01T00:00:00Z", totals: { sessions: 2, prompts: 3, events: 9 }, projects: [], machines: [], tools: [{ tool: "Bash", calls: 4 }],
		...(search.includes("machine=older") ? {} : { days: [{ day: "2026-01-02", sessions: 2, prompts: 3, events: 9 }], day_count: 3 }) });
	if (pathname === "/x/work-state") return Response.json({ error: "list not found" }, { status: 404 });
	if (["/x/files", "/x/commands", "/x/links"].includes(pathname)) return Response.json({ project: "p", session: null, total: 0, truncated: false, files: [], commands: [], links: [],
		...(search.includes("machine=older") ? {} : { sort: "often" }) });
	if (pathname === "/x/redact") {
		const { after, text } = await requests.at(-1)!.body;
		return Response.json({ ...(text === "older" ? {} : { chosen: text !== undefined }), scanned: 10, events: 1, list_entries: after ? 0 : 1, next: after ? null : "u1" });
	}
	if (pathname === "/x/sessions" && !search.includes("since")) return Response.json({ sessions: [{ ...HIT, first_ts: HIT.ts, last_ts: HIT.ts }] });
	if (pathname === "/x/sessions") return Response.json({ error: "since must be like 7d" }, { status: 400 });
	if (pathname === "/x/session" && search.includes("around=e%3A1")) return Response.json({ session: HIT, events: [{ ...HIT, uuid: "e:0", text: "a\nb" }, { ...HIT, text: "line 1\nline 2" }] });
	if (pathname === "/x/session" && search.includes("around=codes")) return Response.json({ session: HIT, events: [{ ...HIT, uuid: "codes", text: "\x1b]0;title\x07\x1b[32mok\x1b[0m" }] });
	if (pathname === "/x/session" && search.includes("around=old")) return Response.json({ error: "id is required" }, { status: 400 });
	if (pathname === "/x/session" && search.includes("around")) return Response.json({ error: "event not found" }, { status: 404 });
	if (pathname === "/x/session" && search.includes("id=go")) return Response.json({ session: { ...HIT, session_id: "go-1", client: "codex", cwd: "/a", first_ts: HIT.ts, last_ts: HIT.ts }, total: 1, next_offset: null, events: [HIT] });
	if (pathname === "/x/session") return Response.json({ error: "session not found" }, { status: 404 });
	return Response.json({ ok: true });
} });
afterAll(() => { server.stop(true); });

async function cli(args: string[], env: Record<string, string> = {}) {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), ...args], {
		env: { ...process.env, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "good", ...env }, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
}

describe("help", () => {
	test("no arguments, --help and help <command> print help on stdout and exit 0", async () => {
		for (const args of [[], ["--help"], ["-h"], ["help"]]) expect(await cli(args)).toMatchObject({ code: 0, err: "", out: expect.stringContaining("Commands:") });
		for (const args of [["help", "search"], ["search", "-h"]]) expect((await cli(args)).out).toContain("--kind");
	});
	test("every command is listed once, in a group", async () => {
		const listed = (await cli(["--help"])).out.split("Commands:")[1]!.split("\nFlags:")[0]!.match(/^  \S+/gm)!.map((l) => l.trim());
		expect(listed.toSorted()).toEqual(Object.keys(COMMANDS).toSorted());
		for (const names of Object.values(GROUPS)) for (const name of names) expect(COMMANDS).toHaveProperty(name);
	});
	test("help with another word finds the commands that have to do with it", async () => {
		expect(await cli(["help", "spreadsheet"])).toMatchObject({ code: 0, out: expect.stringContaining("\n  hours ") });
		expect((await cli(["help", "BACKUP"])).out).toContain("\n  restore ");
		expect(await cli(["help", "serch"])).toMatchObject({ code: 2, err: expect.stringContaining('Did you mean "search"?') });
	});
	test("--version matches package.json", async () => { expect((await cli(["--version"])).out.trim()).toBe(version); });
	test("every command has an example", () => { for (const c of Object.values(COMMANDS)) expect(c.examples.length).toBeGreaterThan(0); });
});

test("session without an id shows the newest of the project", async () => {
	expect(await cli(["session", "-p", "p"])).toMatchObject({ code: 1, err: expect.stringContaining("No session has that id") }); // this server knows none
	expect(requests.slice(-2).map((r) => r.path)).toEqual(["/x/sessions?project=p&limit=1", "/x/session?id=s1&limit=200&offset=0"]);
	expect((await cli(["session", "s1", "-p", "p"])).code).toBe(2);
});
test("stats shows days, and does not take an older memory's count for a filtered one", async () => {
	expect((await cli(["stats", "--machine", "mac"])).out).toBe("Since 2026-01-01 00:00 UTC: 2 sessions, 3 prompts, 9 events\n\nDays\n  Fri 2026-01-02: 2 sessions, 3 prompts, 9 events\n  2 earlier days are not shown. See them with --until\n\nMost used tools\n  Bash: 4\n");
	expect(requests.at(-1)!.path).toContain("machine=mac&timezone=");
	expect((await cli(["stats", "--machine", "older"])).code).toBe(1);
});
test("stored text cannot control the terminal", async () => {
	expect((await cli(["show", "codes"])).out).toContain("\n␛]0;title␇ok\n");
});
test("session ends with the command that goes on with it, and names another machine", async () => {
	expect((await cli(["session", "go"])).out.trim()).toEndWith("Go on with this session on mac: cd /a && codex resume go-1");
	expect(JSON.parse((await cli(["session", "go", "--json"])).out).resume).toBe("cd /a && codex resume go-1");
});
test("delete needs --force without a terminal, and says what it removed", async () => {
	const before = requests.length;
	const refused = await cli(["delete", "s1"]);
	expect(refused.code).toBe(2);
	expect(refused.err).toContain("--force");
	expect(requests.length).toBe(before);
	expect(await cli(["delete", "s1", "--force"])).toMatchObject({ code: 0, out: expect.stringContaining("Deleted session s1 (3 events)") });
});
test("delete a project or a list: one kind at a time, --dry-run only asks for the counts", async () => {
	const before = requests.length;
	for (const wrong of [["delete"], ["delete", "s1", "--project", "p"], ["delete", "--project", "*", "--force"], ["delete", "--project", "", "--force"], ["delete", "--list", " ", "--force"], ["delete", "--project", "p"]]) {
		expect((await cli(wrong)).code).toBe(2);
	}
	expect(requests.length).toBe(before);
	expect((await cli(["delete", "--project", "p", "--dry-run"])).out).toStartWith("Would delete:\nEverything of project p: 2 sessions (5 events) and 1 list entries\nThese sessions began in another project");
	expect(requests.slice(before).map((r) => r.path)).toEqual(["/x/project?project=p&dry_run=true"]);
	expect((await cli(["delete", "--project", "p", "--force"])).out).toContain("Deleted project p: 2 sessions (5 events) and 1 list entries.");
	expect(requests.at(-1)?.path).toBe("/x/project?project=p");
	expect(await cli(["delete", "--list", "l", "-p", "p", "--force"])).toMatchObject({ code: 1, err: expect.stringContaining("no list with that name") });
	expect(requests.at(-1)?.path).toBe("/x/work-state?project=p&list=l");
});
test("delete --tag goes with a project only, and says which projects it is about", async () => {
	const before = requests.length;
	for (const wrong of [["--tag", " "], ["s1", "--tag", "a"], ["--tag", "a", "--before", "1d", "-p", "p"], ["--tag", "a", "--list", "l"], ["--tag", "a", "--machine", "m"]]) expect((await cli(["delete", ...wrong, "--force"])).code).toBe(2);
	expect((await cli(["delete", "--tag", "acme"])).code).toBe(2);
	expect(requests.length).toBe(before);
	expect((await cli(["delete", "--tag", "acme", "--dry-run"])).out).toStartWith("Would delete:\n2 sessions (5 events) with the tag #acme, of the projects blog, shop\n");
	expect((await cli(["delete", "--tag", "acme", "-p", "shop", "--force"])).out).toStartWith("Deleted 2 sessions");
	expect(requests.slice(before).map((r) => r.path)).toEqual(["/x/tag?tag=acme&dry_run=true", "/x/tag?tag=acme&project=shop"]);
});
test("delete --before names the projects it is for, and never takes a filter for all", async () => {
	const before = requests.length;
	for (const wrong of [["--before", "365d"], ["s1", "--before", "365d"], ["--before", "365d", "-p", "p", "--list", "l"], ["--before", " ", "-p", "p"], ["-p", "p", "--machine", "mac"], ["-p", "p", "--client", "codex"]]) {
		expect((await cli(["delete", ...wrong, "--force"])).code).toBe(2);
	}
	expect(requests.length).toBe(before);
	expect((await cli(["delete", "--before", "365d", "-p", "*", "--machine", "mac", "--dry-run"])).out).toBe("Would delete:\n2 sessions (5 events) of every project on mac without work since 2026-01-02 03:04 UTC\n1 more are pinned, and stay.\n");
	expect(requests.at(-1)?.path).toBe("/x/sessions?before=365d&project=*&machine=mac&dry_run=true");
	expect((await cli(["delete", "--before", "365d", "-p", "p", "--force"])).out).toStartWith("Deleted 2 sessions");
	expect(requests.at(-1)?.path).toBe("/x/sessions?before=365d&project=p");
});
test("search sends its filters, and the API's reason for a 400 is shown", async () => {
	await cli(["search", "a", "-p", "*", "--since", "7d", "--machine", "mac", "--client", "codex", "--relevance"]);
	expect(requests.at(-1)?.body).toEqual({ query: "a", limit: 20, since: "7d", machine: "mac", client: "codex", sort: "relevance" });
	await cli(["search", "a", "--since", "yesterday", "--until", "today"], { TZ: "Asia/Jakarta" });
	const { since, until } = requests.at(-1)?.body;
	expect([since, until].map((t) => t.slice(11))).toEqual(["17:00:00.000Z", "17:00:00.000Z"]);
	expect(Date.parse(until) - Date.parse(since)).toBe(86_400_000);
	await cli(["search", "a", "--during", "2025-12"], { TZ: "Asia/Jakarta" });
	expect(requests.at(-1)?.body).toMatchObject({ since: "2025-11-30T17:00:00.000Z", until: "2025-12-31T17:00:00.000Z" });
	expect(await cli(["search", "a", "--during", "soon"])).toMatchObject({ code: 2, err: expect.stringContaining("last-month") });
	expect(await cli(["search", "a", "--during", "2025", "--until", "1d"])).toMatchObject({ code: 2, err: expect.stringContaining("not both") });
	expect(await cli(["recover", "a", "--during", "2025"])).toMatchObject({ code: 2, err: expect.stringContaining("does not apply") });
	expect(await cli(["sessions", "--since", "soon"])).toMatchObject({ code: 1, err: expect.stringContaining("since must be like 7d") });
});

test("sessions --untagged says so when the memory is too old for that, and goes without --tag", async () => {
	expect(await cli(["sessions", "--untagged", "-p", "p"])).toMatchObject({ code: 1, err: expect.stringContaining("extra-memory update") });
	expect(requests.at(-1)?.path).toBe("/x/sessions?untagged=true&project=p&limit=20");
	expect(await cli(["sessions", "--untagged", "--tag", "x"])).toMatchObject({ code: 2, err: expect.stringContaining("not both") });
});
test("sessions --csv prints a table, and goes without --json", async () => {
	expect((await cli(["sessions", "--csv", "-p", "p"])).out).toStartWith("start,end,project,machine,tool,tags,title,session\n");
	expect(requests.at(-1)?.path).toBe("/x/sessions?project=p&limit=100");
	expect(await cli(["sessions", "--csv", "--json"])).toMatchObject({ code: 2, err: expect.stringContaining("not both") });
});
test("sessions --unfinished says so when the memory is too old for that", async () => {
	expect(await cli(["sessions", "--unfinished", "-p", "p"])).toMatchObject({ code: 1, err: expect.stringContaining("extra-memory update") });
	expect(requests.at(-1)?.path).toBe("/x/sessions?unfinished=true&project=p&limit=20");
});
test("--often sorts a list by how often, and says so when the memory is too old for that", async () => {
	for (const list of ["files", "commands", "links"]) {
		expect((await cli([list, "a", "b", "-p", "p", "--often"])).code).toBe(0);
		expect(requests.at(-1)?.path).toBe(`/x/${list}?project=p&sort=often&limit=20&query=a+b`);
		expect(await cli([list, "-p", "p", "--machine", "older", "--often"])).toMatchObject({ code: 1, out: "", err: expect.stringContaining("extra-memory update") });
		expect((await cli([list, "-p", "p", "--machine", "older"])).code).toBe(0);
	}
	expect((await cli(["files", "a", "-p", "p", "--machine", "older"])).code).toBe(1);
});

test("search stays in one session, and says so when the memory is too old for that", async () => {
	expect(await cli(["search", "x", "--exact"])).toMatchObject({ code: 1, out: "" }); // this stand-in is an old memory
	expect(await cli(["search", "x", "--tool", "Bash"])).toMatchObject({ code: 1, out: "" });
	expect(await cli(["search", "x", "--exact", "--relevance"])).toMatchObject({ code: 2, out: "" });
	expect(await cli(["search", "x", "--oldest", "--relevance"])).toMatchObject({ code: 2, out: "" });
	expect((await cli(["search", "x", "--session", "full"])).out).toBe("No matches in session full-id.\n");
	expect(requests.at(-1)?.body).toEqual({ query: "x", session: "full", limit: 20 });
	expect((await cli(["search", "deploy", "--session", "wide"])).out).toContain("This wider search has matches: deploy*\n");
	expect((await cli(["search", "serach", "--session", "typo"])).out).toBe("No matches in session t.\nDid you mean: search\n");
	expect(await cli(["search", "x", "--session", "old"])).toMatchObject({ code: 1, err: expect.stringContaining("older than this command") });
	expect((await cli(["search", "x", "--session", "full", "--project", "p"])).code).toBe(2);
});
test("redact reads every batch, changes nothing on a dry run, and needs --force without a terminal", async () => {
	expect((await cli(["redact"])).code).toBe(2);
	expect((await cli(["redact", "--dry-run"])).out).toBe("Secrets found in 2 events and 1 list entries, of 20 events.\n");
	expect(requests.at(-1)?.body).toEqual({ after: "u1", dry_run: true });
	expect((await cli(["redact", "--force"])).out).toContain("Removed secrets from 2 events and 1 list entries.");
	expect(requests.at(-1)?.body).toEqual({ after: "u1", dry_run: false });
});
test("redact removes a chosen text, and stops before an older memory changes something else", async () => {
	expect((await cli(["redact", "Jane", "Doe", "--dry-run"])).out).toBe("The text is in 2 events and 1 list entries, of 20 events.\n");
	expect(requests.at(-1)?.body).toEqual({ after: "u1", dry_run: true, text: "Jane Doe" });
	expect((await cli(["redact", "Jane Doe", "--force"])).out).toContain("Removed the text from 2 events");
	expect((await cli(["redact", "-"])).code).toBe(2);
	expect((await cli(["redact", "abc", "--force"])).code).toBe(2);
	expect(await cli(["redact", "older", "--force"])).toMatchObject({ code: 1, err: expect.stringContaining("older version") });
	expect(requests.at(-1)?.body).toEqual({ dry_run: true, text: "older" });
	const { text } = await redactStored({ url: `http://127.0.0.1:${server.port}`, token: "good" }, ["-"], false, true, async () => "from a pipe\n");
	expect(text).toContain("Removed the text");
	expect(requests.at(-1)?.body).toEqual({ after: "u1", dry_run: false, text: "from a pipe" });
});
test("doctor names missing hooks and the newest session", async () => {
	const { out, code } = await cli(["doctor"], { HOME: "/nonexistent", CLAUDE_CONFIG_DIR: import.meta.dir });
	expect(code).toBe(0);
	expect(out).toContain("2026-01-01 10:20 UTC");
	expect(out).toContain("Problem: Claude Code does not run these hooks: SessionStart, UserPromptSubmit, Stop.");
});

describe("usage errors exit 2, on stderr, before any request", () => {
	test.each([[["serch"], 'Did you mean "search"'], [["search"], "usage:"], [["search", "a", "--limit", "0"], "--limit"], [["search", "a", "--kind", "x"], "--kind"],
		[["context", "--kind", "tool"], "does not apply"], [["search", "a", "--nope"], "--nope"], [["toString"], "unknown command"]])("%p", async (args, message) => {
		const before = requests.length;
		const { out, err, code } = await cli(args);
		expect({ out, code }).toEqual({ out: "", code: 2 });
		expect(err).toContain(message);
		expect(requests.length).toBe(before);
	});
	test("suggest stays quiet when nothing is close", () => { expect(suggest("zzzzzzzz")).toBeNull(); });
});

describe("output", () => {
	test("text for people, without escape codes", async () => {
		const { out, code } = await cli(["search", "tunnel", "timeout", "-p", "*"]);
		expect(code).toBe(0);
		expect(out).toBe("2026-01-01 10:20  mac  p  tool:Bash\n  ssh tunnel\n  session s1\n  event e:1\n");
		expect(requests.at(-1)?.body).toEqual({ query: "tunnel timeout", limit: 20 });
	});
	test("show prints the event in full and the ones around it on one line", async () => {
		const { out } = await cli(["show", "e:1", "--limit", "3"]);
		expect(requests.at(-1)?.path).toBe("/x/session?around=e%3A1&limit=3");
		expect(out).toBe("Session s1, project p, on mac\n2026-01-01 10:20  tool:Bash  a b\n\n2026-01-01 10:20  tool:Bash  event e:1\nline 1\nline 2\n\n");
	});
	test("--json is the API's answer", async () => { expect(JSON.parse((await cli(["search", "tunnel", "--json"])).out)).toEqual({ results: [HIT] }); });
});

describe("failures exit 1 and say what to do", () => {
	test("wrong token", async () => { expect(await cli(["doctor"], { XM_TOKEN: "bad" })).toMatchObject({ code: 1, out: "", err: expect.stringContaining("refused the token") }); });
	test("unknown session", async () => { expect(await cli(["session", "nope"])).toMatchObject({ code: 1, err: expect.stringContaining("No session has that id") }); });
	test("unknown event", async () => { expect(await cli(["show", "nope"])).toMatchObject({ code: 1, err: expect.stringContaining("No event has that id") }); });
	test("show on an API that does not know it", async () => { expect(await cli(["show", "old"])).toMatchObject({ code: 1, err: expect.stringContaining("older than this command") }); });
	test("an API without this route", async () => { expect(await cli(["projects"])).toMatchObject({ code: 1, err: expect.stringContaining("older than this command") }); });
	test("API down", async () => { expect(await cli(["doctor"], { XM_URL: "http://127.0.0.1:1" })).toMatchObject({ code: 1, err: expect.stringContaining("Cannot reach") }); });
	test("no config", async () => { expect(await cli(["doctor"], { XM_URL: "", XM_TOKEN: "", HOME: "/nonexistent" })).toMatchObject({ code: 1, err: expect.stringContaining("client.json") }); });
});
