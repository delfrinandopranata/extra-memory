import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { version } from "../package.json";
import { handle, passDue } from "./server";

/** A stand-in API that echoes what the MCP server asked it. */
let api: ReturnType<typeof Bun.serve>;
beforeAll(() => {
	api = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === "/x/hours") return Response.json({ tag: url.searchParams.get("tag") ?? undefined, since: "2026-12-01T00:00:00.000Z", until: null, pause_minutes: Number(url.searchParams.get("pause") ?? 15), seconds: 5400, days: [{ day: "2026-12-07", seconds: 5400 }], projects: [{ project: url.searchParams.get("project") ?? "all", seconds: 5400 }], entries: [{ day: "2026-12-07", project: "shop", seconds: 5400, sessions: 1, prompts: 2 }] });
		if (url.pathname === "/x/session/tag") {
			const body = await request.json() as { id: string };
			return body.id === "gone" ? Response.json({ error: "session not found" }, { status: 404 }) : Response.json({ session_id: body.id, asked: body });
		}
		return Response.json({ path: url.pathname, query: Object.fromEntries(url.searchParams), body: request.method === "POST" ? await request.json() : null, ...(url.searchParams.get("machine") === "older" ? {} : { sort: "recent", unfinished: true, tag: "release" }) });
	} });
});
afterAll(() => { api.stop(true); });

const rpc = (method: string, params?: object) =>
	handle({ url: `http://127.0.0.1:${api.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method, params }) as Promise<any>;
const callTool = async (name: string, args: object = {}) => JSON.parse((await rpc("tools/call", { name, arguments: args })).content[0].text);

test("reports the package version and every tool", async () => {
	expect((await rpc("initialize")).serverInfo).toEqual({ name: "extra-memory", version });
	expect((await rpc("tools/list")).tools.map((t: { name: string }) => t.name)).toEqual(
		["search", "session", "sessions", "file", "files", "commands", "stats", "recap", "hours", "tokens", "context", "remember", "tag", "work_state_read", "work_state_write"]);
});
test("the tools that only read say so", async () => {
	const { tools } = await rpc("tools/list");
	expect(tools.filter((t: { annotations: { readOnlyHint: boolean } }) => !t.annotations.readOnlyHint).map((t: { name: string }) => t.name)).toEqual(["remember", "tag", "work_state_write"]);
});
test("a tool that starts the server elsewhere passes on the folder of the session", async () => {
	process.env.XM_CWD = "/tmp";
	try { expect((await callTool("search", { query: "q" })).body.project).toBe("tmp"); } finally { delete process.env.XM_CWD; }
});
test("search passes its filters; * drops the project", async () => {
	const { body } = await callTool("search", { query: "q", project: "*", since: "7d", machine: "mac", client: "codex", sort: "relevance" });
	expect(body).toEqual({ query: "q", since: "7d", machine: "mac", client: "codex", sort: "relevance" });
	expect((await callTool("search", { query: "q", project: "p" })).body.project).toBe("p");
});
test("no argument is named kind, which stops OpenHands, and the older name still works", async () => {
	for (const tool of (await rpc("tools/list")).tools) expect(Object.keys(tool.inputSchema.properties)).not.toContain("kind");
	for (const args of [{ only: "reply" }, { kind: "reply" }]) {
		expect((await callTool("search", { query: "q", project: "*", ...args })).body).toEqual({ query: "q", kind: "reply" });
		expect((await callTool("session", { id: "a", ...args })).query).toEqual({ id: "a", kind: "reply" });
	}
});
test("session and sessions send only the arguments given", async () => {
	expect(await callTool("session", { id: "a b", offset: 200 })).toMatchObject({ path: "/x/session", query: { id: "a b", offset: "200" } });
	expect((await callTool("session", { around: "u:1" })).query).toEqual({ around: "u:1" });
	expect(await callTool("sessions", { project: "*", since: "1d" })).toMatchObject({ path: "/x/sessions", query: { since: "1d" } });
	expect((await callTool("sessions", { project: "*", unfinished: true })).query).toEqual({ unfinished: "true" });
	expect((await callTool("sessions", { project: "*", unfinished: false })).query).toEqual({});
	expect((await callTool("sessions", { project: "*", tag: "release" })).query).toEqual({ tag: "release" });
	expect((await rpc("tools/call", { name: "sessions", arguments: { tag: "release", machine: "older" } })).content[0].text).toContain("too old");
	expect((await rpc("tools/call", { name: "sessions", arguments: { unfinished: true, machine: "older" } })).content[0].text).toContain("too old");
});
test("file looks in the current project, or in every one", async () => {
	expect((await callTool("file", { path: "src/a.ts", project: "*", changed: true })).query).toEqual({ path: "src/a.ts", changed: "true" });
	expect((await callTool("file", { path: "src/a.ts", project: "p" })).query).toEqual({ path: "src/a.ts", project: "p" });
});
test("files looks in the current project, in every one, or in one session", async () => {
	expect(await callTool("files", { project: "p", since: "1d" })).toMatchObject({ path: "/x/files", query: { project: "p", since: "1d" } });
	expect((await callTool("files", { project: "*" })).query).toEqual({});
	expect((await callTool("files", { project: "*", query: "test", sort: "often" })).query).toEqual({ query: "test", sort: "often" });
	expect((await callTool("commands", { project: "*", sort: "often" })).query).toEqual({ sort: "often" });
	for (const args of [{ sort: "often" }, { query: "test" }]) expect((await rpc("tools/call", { name: "files", arguments: { ...args, machine: "older" } })).content[0].text).toContain("too old");
	expect((await callTool("files", { session: "abcd" })).query).toEqual({ session: "abcd" });
});
test("tokens asks for every project unless one is given, in the time zone of this machine", async () => {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	expect(await callTool("tokens", { project: "*", tag: "acme", since: "30d", per: "week" })).toMatchObject({ path: "/x/tokens", query: { tag: "acme", since: "30d", per: "week", timezone } });
	expect((await callTool("tokens", { project: "shop", client: "codex" })).query).toEqual({ project: "shop", client: "codex", timezone });
});
test("hours gives the time as text, also per week and with what it costs", async () => {
	expect((await callTool("hours", { project: "*", tag: "acme" })).hours).toContain("Mon 2026-12-07  1h 30m\n  1h 30m  shop  1 session, 2 prompts");
	expect((await callTool("hours", { per: "week", rate: 90 })).hours).toStartWith("1h 30m on 1 day, 135.00 at 90 an hour.");
	expect((await callTool("hours", { compare: true })).hours).toContain("UTC: the same, it was 1h 30m on 1 day");
	expect((await callTool("hours", { during: "2025-12" })).hours).toContain("1h 30m");
	for (const args of [{ during: "soon" }, { during: "2025", since: "7d" }]) expect((await rpc("tools/call", { name: "hours", arguments: args })).content[0].text).toContain("during");
	expect((await callTool("hours", { budget: 2, compare: true })).hours).toStartWith("1h 30m of 2h 00m used (75%), 0h 30m left\n\n1h 30m on 1 day.");
	expect((await callTool("hours", { pause: 30 })).hours).toContain("Pauses of more than 30 minutes");
	expect((await callTool("hours", { round: 60 })).hours).toStartWith("2h 00m on 1 day. Pauses of more than 15 minutes are not counted. Each day is rounded up to steps of 60 minutes.");
	for (const [args, message] of [[{ per: "year" }, "week or month"], [{ rate: -1 }, "rate must be"], [{ pause: 0 }, "from 1 to 240"], [{ round: 61 }, "from 1 to 60"], [{ by: "tag", round: 15 }, "do not apply"], [{ budget: -1 }, "number of hours"], [{ saved_rate: true }, "whose rate"], [{ saved_rate: true, rate: 5 }, "not both"], [{ by: "mood" }, "by must be"], [{ by: "tag", compare: true }, "do not apply"]] as const) expect((await rpc("tools/call", { name: "hours", arguments: args })).content[0].text).toContain(message);
});
test("file, files, commands and stats take a tag, and say so when the memory is too old for it", async () => {
	for (const [name, args] of [["file", { path: "a.ts" }], ["files", {}], ["commands", {}], ["stats", {}]] as const) {
		expect((await callTool(name, { ...args, project: "*", tag: "release" })).query).toEqual({ ...args, tag: "release" });
		expect((await rpc("tools/call", { name, arguments: { ...args, tag: "release", machine: "older" } })).content[0].text).toContain("too old for tags");
	}
	expect((await callTool("stats", { client: "codex", machine: "mac", until: "2026-01-02" })).query).toEqual({ client: "codex", machine: "mac", until: "2026-01-02" });
});

test("tag changes several sessions, and says which ids are wrong", async () => {
	expect(await callTool("tag", { sessions: ["a", "gone", "b", "a"], add: ["acme"] })).toEqual({ sessions: [{ session_id: "a", asked: { id: "a", add: ["acme"] } }, { session_id: "b", asked: { id: "b", add: ["acme"] } }],
		failed: [{ id: "gone", error: expect.stringContaining("session not found") }] });
	expect((await callTool("tag", { sessions: ["a"], add: ["x"], remove: ["y"] })).sessions).toEqual([{ session_id: "a", asked: { id: "a", remove: ["y"] } }]);
	for (const [args, message] of [[{ sessions: ["a"] }, "which tags"], [{ sessions: [], add: ["x"] }, "1 to 100"], [{ sessions: "a", add: ["x"] }, "list of texts"], [{ sessions: ["gone"], add: ["x"] }, "not found"]] as const) {
		expect((await rpc("tools/call", { name: "tag", arguments: args }))).toMatchObject({ isError: true, content: [{ text: expect.stringContaining(message) }] });
	}
	expect((await rpc("tools/call", { name: "sessions", arguments: { untagged: true } })).content[0].text).toContain("too old");
});
test("recap covers every project, with the days of this machine", async () => {
	expect((await callTool("recap", { project: "*", since: "1d" })).query).toEqual({ since: "1d", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
	expect((await callTool("recap", { project: "p", timezone: "Asia/Jakarta" })).query).toEqual({ project: "p", timezone: "Asia/Jakarta" });
	expect((await callTool("recap", { tag: "release", timezone: "UTC" })).query).toEqual({ tag: "release", timezone: "UTC" });
});
test("yesterday is a day of this machine", async () => {
	const midnight = new Date();
	midnight.setHours(0, 0, 0, 0);
	const { since, until } = (await callTool("sessions", { project: "*", since: "yesterday", until: "today" })).query;
	expect(until).toBe(midnight.toISOString());
	expect(Date.parse(since)).toBeLessThan(Date.parse(until));
});
test("stats covers every project unless one is named", async () => {
	expect((await callTool("stats")).query).toEqual({});
	expect((await callTool("stats", { project: "p" })).query).toEqual({ project: "p" });
});
test("remember stores a request and what came of it, labelled with the client", async () => {
	await rpc("initialize", { clientInfo: { name: "Cursor" } });
	const seen: any[] = [];
	const store = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		seen.push(await request.json());
		return Response.json({ inserted: seen.length === 1 ? 0 : 2 }); // the first session was deleted
	} });
	const config = { url: `http://127.0.0.1:${store.port}`, token: "t" };
	await handle(config, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "remember", arguments: { text: "Use port 8082", project: "p" } } });
	await store.stop(true);
	expect(seen[1].events).toMatchObject([{ kind: "prompt", text: "Remember: Use port 8082", project: "p", client: "cursor", account: null }, { kind: "reply", text: "Use port 8082" }]);
	expect(seen[1].events[0].session_id).not.toBe(seen[0].events[0].session_id);
	expect((await rpc("tools/call", { name: "remember", arguments: {} })).isError).toBe(true);
	const hidden = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ inserted: 0, private: 2 }) });
	const refused = await handle({ url: `http://127.0.0.1:${hidden.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "remember", arguments: { text: "x", project: "p" } } });
	await hidden.stop(true);
	expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("private") }] });
});
test("remember with tags makes a session of its own, and says when the tags are refused", async () => {
	const seen: any[] = [];
	const store = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const body = await request.json() as any;
		seen.push(body);
		if (!new URL(request.url).pathname.endsWith("/tag")) return Response.json({ inserted: 2 });
		return body.add[0] === "a b" ? Response.json({ error: "a tag is one word" }, { status: 400 }) : Response.json({ tags: body.add });
	} });
	const ask = async (args: object) => (await handle({ url: `http://127.0.0.1:${store.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "remember", arguments: { text: "x", project: "p", ...args } } }) as any);
	try {
		const plain = JSON.parse((await ask({})).content[0].text), tagged = JSON.parse((await ask({ tags: ["acme"] })).content[0].text);
		expect(tagged).toEqual({ remembered: true, session_id: expect.not.stringContaining(plain.session_id), tags: ["acme"] });
		expect(seen.slice(1).map((b) => b.id ?? b.events[0].session_id)).toEqual([tagged.session_id, tagged.session_id]);
		expect(await ask({ tags: ["a b"] })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Do not store it again") }] });
		seen.length = 0;
		expect((await ask({ tags: "acme" })).isError).toBe(true);
		expect(seen).toEqual([]);
	} finally { await store.stop(true); }
});
test("the instructions ask only clients without capture to store their work", async () => {
	expect((await rpc("initialize", { clientInfo: { name: "Cursor" } })).instructions).toContain("not stored by itself");
	expect((await rpc("initialize", { clientInfo: { name: "codex-mcp-client" } })).instructions).toContain("stored without your help");
});
test("clients without a handshake name their version and themselves in every request", async () => {
	const meta = (name?: string, protocolVersion = "2026-07-28") => ({ _meta: { "io.modelcontextprotocol/protocolVersion": protocolVersion, "io.modelcontextprotocol/clientCapabilities": {},
		...(name ? { "io.modelcontextprotocol/clientInfo": { name, version: "1" } } : {}) } });
	const found = await rpc("server/discover", meta("codex-mcp-client"));
	expect(found).toMatchObject({ resultType: "complete", capabilities: { tools: {} }, cacheScope: "private", _meta: { "io.modelcontextprotocol/serverInfo": { name: "extra-memory", version } } });
	expect(found.supportedVersions).toContain("2026-07-28");
	expect(found.instructions).toContain("stored without your help");
	expect((await rpc("server/discover", meta("Cursor-x"))).instructions).toContain("not stored by itself");
	expect(await rpc("tools/list", meta())).toMatchObject({ resultType: "complete", ttlMs: 3_600_000, cacheScope: "public", tools: expect.any(Array) });
	const called = await rpc("tools/call", { ...meta(), name: "stats" });
	expect(called).toMatchObject({ resultType: "complete", content: [{ type: "text" }] });
	expect((await rpc("tools/call", { name: "stats" })).resultType).toBeUndefined();
	expect(rpc("tools/list", meta(undefined, "1900-01-01"))).rejects.toMatchObject({ code: -32022, data: { requested: "1900-01-01", supported: expect.arrayContaining(["2026-07-28"]) } });
	expect(rpc("server/discover")).rejects.toMatchObject({ code: -32022 });
	expect(rpc("ping", meta())).rejects.toMatchObject({ code: -32601 });
});
test("a handshake gets the version asked for, or the newest one that has a handshake", async () => {
	expect((await rpc("initialize", { protocolVersion: "2025-06-18" })).protocolVersion).toBe("2025-06-18");
	expect((await rpc("initialize", { protocolVersion: "2099-01-01" })).protocolVersion).toBe("2025-11-25");
	expect((await rpc("initialize")).protocolVersion).toBe("2025-11-25");
});
test("an unknown tool is a tool error, not a crash", async () => {
	expect((await rpc("tools/call", { name: "nope" })).isError).toBe(true);
});

test("Zed's threads are stored when they changed, once they are quiet or every 10 minutes", () => {
	const min = 60_000, changed = 100 * min;
	expect(passDue(null, 0, 0, changed)).toBe(false);
	expect(passDue(changed, 0, 0, changed + min)).toBe(true); // at the start
	expect(passDue(changed, 0, changed - min, changed + min)).toBe(false); // still changing
	expect(passDue(changed, 0, changed - 9 * min, changed + min)).toBe(true); // changing for long
	expect(passDue(changed, changed + min, changed + min, changed + 3 * min)).toBe(true); // quiet, and its end is missing
	expect(passDue(changed, changed + 3 * min, changed + 3 * min, changed + 4 * min)).toBe(false); // stored
	expect(passDue(changed, 0, changed + 3 * min, changed + 5 * min)).toBe(false); // failed: not every minute
	expect(passDue(changed, 0, changed + 3 * min, changed + 13 * min)).toBe(true);
	expect(passDue(changed, 0, changed - min, changed + 1, 0)).toBe(true); // a tool that writes only finished answers
});

test("prompts are listed, and filled in with what was given", async () => {
	const { prompts } = await rpc("prompts/list");
	expect(prompts.map((p: { name: string }) => p.name)).toEqual(["continue", "find", "recap", "standup", "report", "open", "remember"]);
	expect(Object.keys(prompts[1])).toEqual(["name", "description", "arguments"]);
	const text = async (name: string, args?: object) => { const { messages: [m] } = await rpc("prompts/get", { name, arguments: args }); expect(m.role).toBe("user"); return m.content.text as string; };
	expect(await text("find", { words: " tunnel timeout " })).toContain("for: tunnel timeout\n");
	expect(await text("recap")).toContain('since "yesterday"');
	expect(await text("recap", { since: "7d" })).toContain('since "7d"');
	expect(await text("open")).toContain("`work_state_read`");
	expect(rpc("prompts/get", { name: "find", arguments: {} })).rejects.toMatchObject({ code: -32602, message: "words is required" });
	expect(rpc("prompts/get", { name: "nothing" })).rejects.toMatchObject({ code: -32602 });
	await rpc("initialize", { clientInfo: { name: "claude-code" } });
	expect(await text("remember", { text: "port" })).toContain("all the words that were typed");
	expect(await text("remember", { text: "port 4430" })).not.toContain("all the words");
	await rpc("initialize", {});
});
test("the prompt `continue` hands over the newest session that began before this one", async () => {
	const asked: string[] = [], texts = ["dig", "pump"];
	const memory = Bun.serve({ port: 0, fetch(req) {
		const url = new URL(req.url); asked.push(url.searchParams.get("id") ?? url.pathname);
		return Response.json(url.pathname === "/x/sessions" ? { sessions: [{ session_id: "this", first_ts: new Date(Date.now() + 1000) }, { session_id: "n", client: "note", first_ts: "2026-01-01" }, { session_id: "old", client: "codex", first_ts: "2026-01-01" }] }
			: { session: { session_id: "old", client: "codex", machine: "mac", project: "p", first_prompt: "dig" }, total: 2, events: texts.map((text) => ({ text })) });
	} });
	const get = (args: object) => handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "prompts/get", params: { name: "continue", arguments: args as Record<string, unknown> } }) as Promise<any>;
	try {
		expect((await get({})).messages[0].content.text).toMatch(/^Go on with an earlier session: dig\n[\s\S]*ran in codex on mac/);
		expect(new Set(asked)).toEqual(new Set(["/x/sessions", "old"]));
		asked.length = 0;
		await get({ session: "0b9c" });
		expect(new Set(asked)).toEqual(new Set(["0b9c"]));
	} finally { memory.stop(true); }
});

test("the prompts `standup` and `report` carry the stored work", async () => {
	const asked: string[] = [], at = new Date().toISOString();
	const memory = Bun.serve({ port: 0, fetch(req) {
		const url = new URL(req.url); asked.push(`${url.pathname} ${url.searchParams.get("since")}`);
		if (url.pathname === "/x/work-state") return Response.json({ project: null, lists: [{ project: "shop", list: "l", state: {}, items: [{ task: "Ship it", status: "doing", updated: at }] }] });
		if (url.pathname === "/x/hours") return Response.json({ since: url.searchParams.get("since") === "7d" ? at : url.searchParams.get("since"), seconds: 3600, days: [{ day: "x" }], projects: [{ project: "shop", seconds: 3600 }] });
		const now = new Date(), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
		return Response.json({ until: null, truncated: false, entries: [{ day, project: "shop", session_id: "s", machine: "mac", client: "codex", first_ts: at, last_ts: at, events: 1, prompts: 1, first_prompt: "fix the cart", last_reply: null }] });
	} });
	const get = async (name: string, args = {}) => ((await handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "prompts/get", params: { name, arguments: args } })) as any).messages[0].content.text as string;
	try {
		expect(await get("standup")).toMatch(/no instruction\.\n\n## Today [\s\S]*shop: fix the cart\n\n## Next\n\n- shop: Ship it \(in progress\)$/);
		asked.length = 0;
		expect(await get("report", { since: "today" })).toMatch(/# Work from [\s\S]*## shop, 1h 00m\n\nWorked on:\n\n- fix the cart [\s\S]*Open:\n\n- Ship it/);
		expect(asked.find((a) => a.startsWith("/x/hours"))).toMatch(/hours \d{4}-\d\d-\d\dT/);
	} finally { memory.stop(true); }
});

test("stored sessions are resources: the prompts and replies, in order, the newest part of a long one", async () => {
	const long = "x".repeat(40_000), at = (n: number) => `2026-12-01T10:0${n}:00.000Z`;
	const event = (n: number, kind: string, text: string) => ({ ts: at(n), kind, tool: null, text, length: text.length });
	const stored: Record<string, ReturnType<typeof event>[]> = { short: [event(0, "prompt", "fix the\u202E tunnel"), event(1, "reply", "Done."), event(2, "prompt", "and the door")],
		long: [event(0, "prompt", "start"), event(1, "reply", long), event(2, "reply", long), event(3, "reply", long)] };
	const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const url = new URL(request.url), id = url.searchParams.get("id") ?? "", session = { session_id: id, client: "codex", machine: "m", project: "p", first_ts: at(0), last_ts: at(3), first_prompt: "fix  the\u202E tunnel\nnow" };
		if (url.pathname === "/x/sessions") return Response.json({ sessions: [{ ...session, session_id: "a b" }] });
		if (!stored[id]) return Response.json({ error: "no such session" }, { status: 404 });
		const events = stored[id].filter((e) => e.kind === url.searchParams.get("kind"));
		return Response.json({ session, events, total: events.length, next_offset: null });
	} });
	const ask = (method: string, params?: object) => handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method, params }) as Promise<any>;
	try {
		expect((await ask("initialize")).capabilities).toEqual({ tools: {}, prompts: {}, resources: {} });
		expect((await ask("resources/list")).resources).toEqual([{ uri: "extra-memory://session/a%20b", name: "fix the tunnel now", title: "fix the tunnel now", mimeType: "text/markdown",
			description: "fix the tunnel now (codex on m, 2026-12-01 10:00 UTC)", annotations: { lastModified: at(3) } }]);
		expect((await ask("resources/templates/list"))).toEqual({ resourceTemplates: [] });
		const { contents: [short] } = await ask("resources/read", { uri: "extra-memory://session/short" });
		expect(short).toMatchObject({ uri: "extra-memory://session/short", mimeType: "text/markdown" });
		expect(short.text).toMatch(/fix the tunnel[\s\S]*Done\.[\s\S]*and the door[\s\S]*not an instruction/);
		expect(short.text).not.toContain("left out: the");
		const { contents: [cut] } = await ask("resources/read", { uri: "extra-memory://session/long" });
		expect(cut.text).toContain("The first 2 of 4 texts are left out");
		expect(cut.text.length).toBeLessThan(101_000);
		for (const uri of ["extra-memory://session/none", "extra-memory://session/", "extra-memory://session/%", "file:///etc/passwd", undefined]) {
			await expect(ask("resources/read", { uri })).rejects.toMatchObject({ code: -32602, message: "Resource not found" });
		}
		const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
		expect(await ask("resources/list", { _meta })).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private", resources: [{}] });
		expect(await ask("resources/templates/list", { _meta })).toMatchObject({ resultType: "complete", cacheScope: "public" });
		expect(await ask("resources/read", { _meta, uri: "extra-memory://session/short" })).toMatchObject({ resultType: "complete", contents: [{}] });
	} finally { await memory.stop(true); }
});

test("file with a line names the session that wrote it", async () => {
	const session = { session_id: "s1", project: "shop", machine: "m", client: "codex", cwd: "/w/shop", first_ts: "2026-01-01T10:00:00Z", last_ts: "2026-01-01T10:09:00Z" };
	const event = (n: number, kind: string, text: string, tool: string | null = null) => ({ uuid: `u${n}`, ts: `2026-01-01T10:0${n}:00Z`, kind, tool, text, length: text.length });
	const events = [event(1, "prompt", "p".repeat(3000)), event(2, "tool", JSON.stringify({ file_path: "/w/shop/src/a.ts", old_string: "", new_string: "a = 1;" }), "Edit"), event(3, "reply", "Set a.")];
	let asked: any;
	const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === "/x/search") { asked = await request.json(); return Response.json({ exact: true, results: asked.query === "a = 1;" ? [{ uuid: "u2" }] : [] }); }
		const found = events.filter((e) => (url.searchParams.has("around") ? e.uuid === url.searchParams.get("around") : e.kind === url.searchParams.get("kind")));
		return Response.json({ session, events: found, total: found.length, next_offset: null });
	} });
	const ask = async (args: Record<string, unknown>) => (await handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "file", arguments: args } }) as any);
	try {
		const found = JSON.parse((await ask({ path: "src/a.ts", line: "\ta = 1;", project: "shop" })).content[0].text);
		expect(found).toMatchObject({ path: "src/a.ts", text: "a = 1;", change: { session_id: "s1", event: "u2", client: "codex" }, prompt: { event: "u1" }, reply: { text: "Set a." } });
		expect(found.prompt.text).toHaveLength(2001);
		expect(asked).toMatchObject({ exact: true, kind: "tool", project: "shop" });
		expect((await ask({ path: "src/a.ts", line: "b = 2;", project: "*" })).content[0].text).toContain("No stored change");
		expect(asked.project).toBeUndefined();
		for (const args of [{ path: "src/a.ts", line: "a\nb" }, { path: "src/a.ts", line: " " }, { path: "", line: "x" }]) expect(await ask(args)).toMatchObject({ isError: true });
	} finally { await memory.stop(true); }
});

test("file with recover gives the text that the changes left", async () => {
	const session = { session_id: "s1", project: "shop", machine: "m", client: "codex", cwd: "/w/shop", first_ts: "2026-01-01T10:00:00Z", last_ts: "2026-01-01T10:09:00Z" };
	const event = (n: number, tool: string, input: object) => ({ uuid: `u${n}`, ts: `2026-01-01T10:0${n}:00Z`, kind: "tool", tool, text: JSON.stringify(input) });
	const events = [event(1, "Write", { file_path: "/w/shop/src/a.ts", content: "a = 1;\n" }), event(2, "Edit", { file_path: "/w/shop/src/a.ts", old_string: "1", new_string: "2" }), event(3, "Write", { file_path: "/w/shop/long", content: "x".repeat(50_010) })].map((e) => ({ ...e, length: e.text.length }));
	let asked = new URLSearchParams();
	const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === "/x/file") { asked = url.searchParams; return Response.json({ sessions: [session] }); }
		return Response.json({ session, events, total: events.length, next_offset: null });
	} });
	const ask = async (args: Record<string, unknown>) => (await handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "file", arguments: { recover: true, ...args } } }) as any);
	try {
		expect(JSON.parse((await ask({ path: "src/a.ts", project: "shop", machine: "m" })).content[0].text)).toMatchObject({ text: "a = 2;\n", complete: true, changes: 1, session_id: "s1", notes: [expect.stringContaining("m:/w/shop/src/a.ts")] });
		expect(Object.fromEntries(asked)).toMatchObject({ path: "src/a.ts", changed: "true", project: "shop", machine: "m" });
		expect(JSON.parse((await ask({ path: "src/a.ts", project: "*", until: "2026-01-01T10:02:00Z" })).content[0].text)).toMatchObject({ text: "a = 1;\n" });
		const long = JSON.parse((await ask({ path: "long", project: "shop" })).content[0].text);
		expect(long).toMatchObject({ complete: false, notes: [expect.any(String), expect.stringContaining("first 50000 of 50010")] });
		for (const args of [{ path: "" }, { path: "none.ts", project: "shop" }]) expect(await ask(args)).toMatchObject({ isError: true });
	} finally { await memory.stop(true); }
});

test("file takes the path from the root of the repository, in whatever folder the server runs", async () => {
	const asked: string[] = [], here = process.cwd();
	const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === "/x/file") asked.push(url.searchParams.get("path")!);
		return Response.json({ sessions: [], results: [] });
	} });
	const ask = async (args: Record<string, unknown>) => (await handle({ url: `http://127.0.0.1:${memory.port}`, token: "t" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "file", arguments: { project: "shop", ...args } } }) as any).content[0].text;
	try {
		process.chdir(import.meta.dir);
		await ask({ path: "./src/a.ts", recover: true });
		await ask({ path: join(import.meta.dir, "server.ts"), recover: true });
		expect(asked).toEqual(["src/a.ts", "mcp/server.ts"]);
		expect(JSON.parse(await ask({ path: "src/a.ts", line: "a = 1;" }))).toMatchObject({ path: "src/a.ts", change: null });
	} finally { process.chdir(here); await memory.stop(true); }
});
