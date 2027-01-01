import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedFiles, codeGiven, fileHistory, pathInRepository, ranCommands, relatedSessions, repeatedPrompts, webLinks } from "./history";
import { OldMemoryError } from "./usage";

let home: string;
beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "xm-history-"));
	await mkdir(join(home, "shop", ".git"), { recursive: true });
	await mkdir(join(home, "shop", "src"));
});
afterAll(() => rm(home, { recursive: true }));

test("a path is taken from the root of its repository, also when the file is gone", () => {
	const src = join(home, "shop", "src");
	expect(pathInRepository("main.ts", src, home)).toBe("src/main.ts");
	expect(pathInRepository("../README.md", src, home)).toBe("README.md");
	expect(pathInRepository(join(src, "a.ts"), "/", home)).toBe("src/a.ts");
	expect(pathInRepository("./notes/a.md", home, home)).toBe("./notes/a.md");
	expect(pathInRepository(join(home, "notes", "a.md"), "/", home)).toBe("notes/a.md");
	expect(pathInRepository("/etc/hosts", home, home)).toBe("/etc/hosts");
});

test("says what each session did, and where to look when there is none", async () => {
	const session = { session_id: "s1", project: "shop", machine: "mac", client: "codex", last_ts: "2026-01-01T10:20:00Z", calls: 3, changes: 1, event: "e1", first_prompt: "fix\nit" };
	let sessions: unknown[] = [session, { ...session, changes: 0, client: null }];
	const queries: string[] = [];
	const server = Bun.serve({ port: 0, fetch(req) {
		queries.push(new URL(req.url).search);
		return Response.json({ path: "/etc/hosts", project: "shop", truncated: false, sessions });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { text } = await fileHistory(config, "/etc/hosts", { project: "shop", changed: undefined });
		expect(queries).toEqual(["?path=%2Fetc%2Fhosts&project=shop"]);
		expect(text).toBe("2026-01-01 10:20  mac (codex)  shop  changed it 1 time\n  fix it\n  session s1\n  event e1\n2026-01-01 10:20  mac  shop  named it in 3 calls\n  fix it\n  session s1\n  event e1");
		sessions = [];
		expect((await fileHistory(config, "/etc/hosts", { changed: "true" })).text).toBe("No session changed /etc/hosts in project shop. Look in every project with --project '*'.");
	} finally { server.stop(true); }
});

test("lists the changed files, with their project only when there can be several", async () => {
	const file = { path: "src/a.ts", project: "shop", changes: 2, sessions: 1, last_ts: "2026-01-01T10:20:00Z", session_id: "s1", event: "e1" };
	let answer: object = { project: "shop", session: null, total: 30, truncated: true, files: [file] };
	const server = Bun.serve({ port: 0, fetch: () => Response.json(answer) });
	const text = async (words: string[] = []) => (await changedFiles({ url: `http://127.0.0.1:${server.port}`, token: "x" }, words, {})).text;
	try {
		expect(await text()).toBe("2026-01-01 10:20  src/a.ts  2 changes in 1 session\n1 of 30 files. Show more with --limit, up to 100.\nOnly the newest 5,000 changes were counted. Use --until to see older ones.");
		answer = { project: null, session: null, total: 1, truncated: false, files: [file] };
		expect(await text()).toBe("2026-01-01 10:20  shop  src/a.ts  2 changes in 1 session");
		answer = { project: null, session: "s1", total: 1, truncated: false, files: [file] };
		expect(await text()).toBe("2026-01-01 10:20  src/a.ts  2 changes");
		answer = { project: null, session: "s1", total: 0, truncated: false, files: [] };
		expect(await text()).toBe("No file was changed in session s1.");
		expect(await text(["src", "test"])).toBe('No file with "src test" was changed in session s1.');
	} finally { server.stop(true); }
});

test("lists the commands, with only the first line of a long one", async () => {
	const ran = { command: "bun test", project: "shop", runs: 2, sessions: 1, last_ts: "2026-01-01T10:20:00Z", machine: "mac", session_id: "s1", event: "e1" };
	let answer: object = { project: "shop", session: null, total: 30, truncated: true, commands: [ran, { ...ran, command: "cat <<E\na\nE", runs: 1 }] };
	const queries: string[] = [];
	const server = Bun.serve({ port: 0, fetch(req) { queries.push(new URL(req.url).search); return Response.json(answer); } });
	const text = async (words: string[] = []) => (await ranCommands({ url: `http://127.0.0.1:${server.port}`, token: "x" }, words, { client: undefined })).text;
	try {
		expect(await text()).toBe("2026-01-01 10:20  2 runs  bun test\n  event e1\n2026-01-01 10:20  1 run  cat <<E  (2 more lines)\n  event e1\n2 of 30 commands. Show more with --limit, up to 100.\nOnly the newest 5,000 runs were counted. Use --until to see older ones.");
		answer = { project: null, session: null, total: 0, truncated: false, commands: [] };
		expect(await text(["docker", "build"])).toBe('No command with "docker build" was run in any project.');
		expect(queries).toEqual(["", "?query=docker+build"]);
	} finally { server.stop(true); }
});

test("asks for one tag, names it when nothing is found, and refuses a memory that does not know it", async () => {
	let tag: string | undefined = "acme";
	const queries: string[] = [];
	const server = Bun.serve({ port: 0, fetch(req) { queries.push(new URL(req.url).search); return Response.json({ project: "shop", session: null, tag, path: "a.ts", total: 0, truncated: false, files: [], commands: [], links: [], blocks: [], prompts: [], sessions: [] }); } });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" }, filter = { tag: "#Acme" };
	const all = [() => changedFiles(config, [], filter), () => ranCommands(config, [], filter), () => webLinks(config, [], filter), () => codeGiven(config, [], filter, false), () => repeatedPrompts(config, [], filter), () => fileHistory(config, "a.ts", filter)];
	try {
		for (const ask of all) expect((await ask()).text).toContain("project shop with the tag #acme. Look in every project with --project '*'.");
		expect(queries[0]).toBe("?tag=%23Acme");
		tag = undefined;
		for (const ask of all) await expect(ask()).rejects.toBeInstanceOf(OldMemoryError);
	} finally { server.stop(true); }
});

test("names the sessions that changed the same files", async () => {
	const base = { session: "s1", project: "shop", files_changed: 2, total: 12, truncated: false };
	let answer: object = { ...base, sessions: [{ session_id: "s2", machine: "mac", client: "codex", last_ts: "2026-01-01T10:20:00Z", first_prompt: "fix\nit", files_shared: 2, files: ["a.ts", "b.ts"] }] };
	const server = Bun.serve({ port: 0, fetch: () => Response.json(answer) });
	const text = async () => (await relatedSessions({ url: `http://127.0.0.1:${server.port}`, token: "x" }, "s1", 10)).text;
	try {
		expect(await text()).toBe("2026-01-01 10:20  mac (codex)  fix it\n  also changed: a.ts, b.ts\n  session s2\n1 of 12 sessions. Show more with --limit, up to 50.");
		answer = { ...base, total: 0, sessions: [] };
		expect(await text()).toBe("No other session of project shop changed the 2 files of session s1.");
		answer = { ...base, files_changed: 0, total: 0, sessions: [] };
		expect(await text()).toBe("Session s1 changed no file, so there is nothing to compare.");
	} finally { server.stop(true); }
});

test("lists the web addresses", async () => {
	const link = { url: "https://bun.sh/docs", project: "shop", times: 2, sessions: 1, last_ts: "2026-01-01T10:20:00Z", session_id: "s1", event: "e1" };
	let answer: object = { project: null, session: null, total: 3, truncated: false, links: [link, { ...link, url: "https://a.io", times: 1 }] };
	const server = Bun.serve({ port: 0, fetch: () => Response.json(answer) });
	const text = async (words: string[] = []) => (await webLinks({ url: `http://127.0.0.1:${server.port}`, token: "x" }, words, {})).text;
	try {
		expect(await text()).toBe("2026-01-01 10:20  shop  https://bun.sh/docs  (2 times)\n  event e1\n2026-01-01 10:20  shop  https://a.io\n  event e1\n2 of 3 addresses. Show more with --limit, up to 100.");
		answer = { project: "shop", session: null, total: 0, truncated: false, links: [] };
		expect(await text(["bun"])).toBe("No web address with \"bun\" is stored in project shop. Look in every project with --project '*'.");
	} finally { server.stop(true); }
});
