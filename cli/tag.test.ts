import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { startBrowse } from "./browse";
import { exportProject, exportTo, importFrom } from "./files";
import { hours } from "./hours";
import { recap } from "./recap";
import { projectTags, renameTag, tag, tagAll, tagNew, tags } from "./tag";

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const get = async (path: string) => (await fetch(`${config.url}${path}`)).json() as any;
const ingest = (events: object[]) => fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events }) });
const event = (session_id: string, project: string, n: number, kind = "prompt") => ({ uuid: `${session_id}-${n}`, session_id, project, ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), kind, text: `${kind} ${n}`, machine: "m" });
const tagged = async (name: string) => (await get(`/x/sessions?tag=${encodeURIComponent(name)}`)).sessions.map((s: any) => [s.session_id, s.tags, s.events]);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-tag-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await ingest([event("aaaa-1", "p", 1), event("aaaa-1", "p", 2, "reply"), event("bbbb-1", "q", 3)]);
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("tags group sessions of every project, each tag once", async () => {
	expect((await tag(config, "aaaa", ["Release", "#billing", "release"], false)).text).toBe("Session aaaa-1 has: #billing #release");
	await tag(config, "aaaa", ["release"], false);
	await tag(config, "bbbb", ["release"], false);
	expect(await tagged("#RELEASE")).toEqual([["bbbb-1", ["release"], 2], ["aaaa-1", ["billing", "release"], 4]]);
	expect(await tagged("billing")).toHaveLength(1);
	expect((await tags(config, undefined)).text).toBe("#release  2 sessions, last on 2026-01-01\n#billing  1 session, last on 2026-01-01");
	expect((await tags(config, "q")).data.tags).toHaveLength(1);
});
test("a tag is no work in the session", async () => {
	expect((await get("/x/sessions?unfinished=true")).sessions.map((s: any) => s.session_id)).toEqual(["bbbb-1"]);
	expect((await get("/x/hours?since=2026-01-01")).seconds).toBe(120);
});
test("the page of a session links its tags, and lists them as no work", async () => {
	expect((await get("/x/session?id=aaaa-1&kind=prompt")).session.tags).toEqual(["billing", "release"]);
	const app = startBrowse(config);
	try {
		const first = await fetch(app.url, { redirect: "manual" }), cookie = first.headers.get("set-cookie")!.split(";")[0];
		const text = await (await fetch(new URL("/session?id=aaaa-1", app.url), { headers: { cookie } })).text();
		expect(text).toContain('Tags: <a href="/?tag=billing">#billing</a>, <a href="/?tag=release">#release</a></p>');
		expect(text).not.toContain("session_tag");
		expect(text.match(/<section/g)).toHaveLength(2);
	} finally { await app.stop(); }
});
test("search, recap and hours count only the sessions with a tag", async () => {
	const found = async (more: object) => (await (await fetch(`${config.url}/x/search`, { method: "POST", body: JSON.stringify({ query: "prompt", kind: "prompt", ...more }) })).json() as any);
	for (const way of [{}, { exact: true }, { sort: "relevance" }]) {
		expect((await found({ tag: "billing", ...way })).results.map((r: any) => r.uuid)).toEqual(["aaaa-1-1"]);
		expect((await found({ tag: "release", ...way })).results).toHaveLength(2);
		expect(await found({ tag: "none", ...way })).toMatchObject({ tag: "none", results: [] });
	}
	expect((await found({ tag: "two words" })).error).toContain("one word");
	expect((await recap(config, { since: "2026-01-01", tag: "billing" } as any)).data.entries.map((e) => e.session_id)).toEqual(["aaaa-1"]);
	expect((await hours(config, { since: "2026-01-01", tag: "#Billing" }, false)).data).toMatchObject({ tag: "billing", seconds: 60 });
});
test("tags come back from an export, also in another order", async () => {
	const { rows } = await get("/x/export?part=events");
	await sql`TRUNCATE xm.tokens, xm.events, xm.sessions`;
	for (const row of rows.toReversed()) await ingest([row]);
	expect(await tagged("release")).toHaveLength(2);
});
test("takes some tags off, or all, and refuses what is no tag", async () => {
	expect((await tag(config, "aaaa", ["billing", "other"], true)).data.tags).toEqual(["release"]);
	expect((await tag(config, "aaaa", [], true)).text).toBe("Session aaaa-1 has no tag.");
	expect((await get("/x/session?id=aaaa-1")).session.events).toBe(2);
	for (const wrong of ["two words", "", "-x", "a,b", "x".repeat(51)]) await expect(tag(config, "aaaa", [wrong], false)).rejects.toThrow("one word");
	await expect(tag(config, "none-1", ["x"], false)).rejects.toThrow("session not found");
	await expect(tag(config, "aaaa", [], false)).rejects.toThrow("say the tag");
	expect((await get("/x/sessions")).sessions.map((s: any) => s.tags)).toEqual([["release"], []]);
});
test("a tag gets another name in every session, also one that exists", async () => {
	const many = Array.from({ length: 103 }, (_, n) => `many-${n}`);
	await ingest(many.map((id, n) => event(id, n % 2 ? "p" : "q", n)));
	for (const id of many) await tag(config, id, ["tpyo"], false);
	await tag(config, "many-0", ["typo"], false);
	expect((await renameTag(config, "#Tpyo", "TYPO")).text).toBe("#tpyo is now #typo, in 103 sessions.");
	expect(await tagged("tpyo")).toEqual([]);
	expect((await tags(config, undefined)).data.tags.find((t) => t.tag === "typo")?.sessions).toBe(103);
	expect((await tagged("typo"))[0][1]).toEqual(["typo"]);
	await expect(renameTag(config, "typo", "#Typo")).rejects.toThrow("two different tags");
	await expect(renameTag(config, "none", "x")).rejects.toThrow("No session has the tag #none");
	await expect(renameTag(config, "typo", "two words")).rejects.toThrow("one word");
	expect((await tags(config, undefined)).data.tags.find((t) => t.tag === "typo")?.sessions).toBe(103);
});
test("every session of a project gets a tag, or loses it", async () => {
	await ingest([...Array.from({ length: 101 }, (_, n) => event(`all-${n}`, "client", n)), event("other-1", "elsewhere", 1)]);
	const sessions = async () => (await tags(config, undefined)).data.tags.find((t) => t.tag === "acme")?.sessions;
	expect((await tagAll(config, ["Acme"], { project: "client" }, false, true)).text).toBe("101 sessions would get #acme. Nothing was changed.");
	expect(await sessions()).toBeUndefined();
	expect((await tagAll(config, ["Acme"], { project: "client" }, false, false)).text).toBe("101 sessions have #acme now.");
	expect(await sessions()).toBe(101);
	expect((await tagAll(config, ["acme"], { project: "client", since: "2026-01-01T01:40:00Z" }, true, false)).text).toBe("1 session is without #acme now.");
	expect(await sessions()).toBe(100);
	await expect(tagAll(config, ["acme"], { project: "none" }, false, false)).rejects.toThrow("No session matches");
});
test("new sessions of a project get its tags by themselves", async () => {
	await ingest([event("old-1", "auto", 1)]);
	expect((await tagNew(config, ["Later", "billing"], "auto", false)).text).toBe("New sessions of auto get: #billing #later");
	expect((await tagNew(config, ["billing"], "auto", true)).data.tags).toEqual(["later"]);
	await ingest([event("old-1", "auto", 2), event("new-1", "auto", 3), event("new-1", "auto", 4, "reply"), event("new-2", "not-auto", 3)]);
	expect(await tagged("later")).toEqual([["new-1", ["later"], 3]]);
	// Taken off one session, it stays off.
	await tag(config, "new-1", [], true);
	await ingest([event("new-1", "auto", 5)]);
	expect(await tagged("later")).toEqual([]);
	expect((await tags(config, "auto")).text).toEndWith("New sessions of auto get: #later");
	expect((await renameTag(config, "later", "soon")).data.sessions).toBe(0);
	expect(await projectTags(config, "auto")).toEqual([{ tag: "soon", project: "auto" }]);
	for (const body of [{ project: "*", add: ["a"] }, { project: "auto" }, { add: ["a"] }, { project: "auto", add: ["two words"] }]) {
		expect((await fetch(`${config.url}/x/project/tags`, { method: "POST", body: JSON.stringify(body) })).status).toBe(400);
	}
});
test("the tags for new sessions are in exports, and follow the name of the project", async () => {
	const rename = (project: string, to: string) => fetch(`${config.url}/x/projects/rename`, { method: "POST", body: JSON.stringify({ project, to }) });
	await tagNew(config, ["other"], "not-auto", false);
	expect((await rename("auto", "auto new")).status).toBe(200);
	expect(await projectTags(config)).toEqual([{ tag: "other", project: "not-auto" }, { tag: "soon", project: "auto new" }]);
	const all = join(dir, "all.gz"), one = join(dir, "one.gz");
	await exportTo(config, all, false);
	await exportProject(config, "auto new", one, false);
	expect((await fetch(`${config.url}/x/project?project=${encodeURIComponent("auto new")}`, { method: "DELETE" })).status).toBe(200);
	expect(await projectTags(config)).toEqual([{ tag: "other", project: "not-auto" }]);
	await tagNew(config, ["other"], "not-auto", true);
	await importFrom(config, one);
	expect(await projectTags(config)).toEqual([{ tag: "soon", project: "auto new" }]);
	await importFrom(config, all);
	expect(await projectTags(config)).toHaveLength(2);
});
test("sessions without any tag can be listed", async () => {
	await ingest([event("bare-1", "bare", 1), event("bare-2", "bare", 2)]);
	await tag(config, "bare-1", ["x"], false);
	const found = await get("/x/sessions?project=bare&untagged=true");
	expect([found.untagged, found.sessions.map((s: any) => s.session_id)]).toEqual([true, ["bare-2"]]);
	expect((await get("/x/sessions?project=bare&untagged=false")).sessions).toHaveLength(2);
	expect((await get("/x/sessions?untagged=yes")).error).toContain("untagged");
	expect((await get("/x/sessions?untagged=true&tag=x")).error).toContain("not both");
});
