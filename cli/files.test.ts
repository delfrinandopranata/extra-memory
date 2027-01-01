import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { readExport } from "../server/transfer";
import { handleXm, migrateXm } from "../server/xm";
import { exportProject, exportTag, importFrom } from "./files";
import { OldMemoryError } from "./usage";

let dir: string, sql: Db, old = false;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
	const { pathname } = new URL(request.url), response = await handleXm(sql, request, pathname);
	if (!old || pathname !== "/x/export") return response;
	const { project: _, tag: __, ...rest } = await response.json() as Record<string, unknown>;
	return Response.json(rest);
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const send = (path: string, body: unknown) => handleXm(sql, new Request(`http://x${path}`, { method: "POST", body: JSON.stringify(body) }), path);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-files-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const event = (uuid: string, session_id: string, project: string) => ({ uuid, session_id, project, ts: "2026-01-01T00:00:00Z", kind: "prompt", text: `text of ${uuid}`, machine: "m" });
	await send("/x/ingest", { events: [...Array.from({ length: 1005 }, (_, n) => event(`shop-${n}`, "s1", "shop")), event("bank-1", "s2", "bank"), event("gone-1", "s3", "shop")] });
	for (const project of ["shop", "bank"]) await send("/x/work-state", { project, list: "l", fields: { task: project } });
	for (const id of ["s1", "s2"]) await send("/x/pins", { id });
	await send("/x/private", { folders: ["secret"] });
	await handleXm(sql, new Request("http://x/x/session?id=s3", { method: "DELETE" }), "/x/session");
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("one project is exported with its lists and pins, and nothing of the others", async () => {
	const file = join(dir, "shop.gz");
	expect((await exportProject(config, "shop", file, false)).data).toMatchObject({ events: 1005, lists: 1 });
	const read: unknown[] = [];
	for await (const batch of readExport(file)) read.push(...batch.rows.map((row) => (typeof row === "string" ? `${batch.part} ${row}` : `${batch.part} ${row.project}`)));
	expect(new Set(read)).toEqual(new Set(["pinned_sessions s1", "lists shop", "events shop"]));
	expect(read).toHaveLength(1007);
});
test("the sessions with a tag are exported, without lists, pins and other tags", async () => {
	const file = join(dir, "tag.gz");
	await send("/x/session/tag", { id: "s2", add: ["acme", "private-word"] });
	expect((await exportTag(config, "#Acme", undefined, file, false)).data).toEqual({ file, tag: "acme", encrypted: false, events: 2 });
	const read = (await Array.fromAsync(readExport(file))).flatMap((b) => b.rows.map((r: any) => [b.part, r.session_id, r.text]));
	expect(read.sort()).toEqual([["events", "s2", "acme"], ["events", "s2", "text of bank-1"]]);
	await expect(exportTag(config, "acme", "shop", file, true)).rejects.toThrow("No session of project shop has the tag #acme");
	old = true;
	try { await expect(exportTag(config, "acme", undefined, file, true)).rejects.toThrow(OldMemoryError); } finally { old = false; }
});
test("the end of a pin is in the file, and comes back with an import", async () => {
	const file = join(dir, "ends.gz"), until = new Date(Date.now() + 86_400_000).toISOString();
	const ends = async () => (await (await handleXm(sql, new Request("http://x/x/pins?project=shop"), "/x/pins")).json() as any).pinned.map((p: any) => p.until && new Date(p.until).toISOString());
	await send("/x/pins/until", { id: "s1", until });
	await exportProject(config, "shop", file, false);
	await send("/x/pins", { id: "s1" });
	expect(await ends()).toEqual([null]);
	await importFrom(config, file);
	expect(await ends()).toEqual([until]);
	await send("/x/pins", { id: "s1" });
});
test("a wrong name, or a memory that knows no such export, leaves the file as it is", async () => {
	const file = join(dir, "good");
	await Bun.write(file, "good");
	await expect(exportProject(config, "shpo", file, true)).rejects.toThrow("Nothing is stored for project shpo");
	old = true;
	await expect(exportProject(config, "shop", file, true)).rejects.toThrow(OldMemoryError);
	expect(await Bun.file(file).text()).toBe("good");
	expect((await readdir(dir)).filter((name) => name.endsWith(".partial"))).toEqual([]);
});
