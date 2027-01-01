import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCopy } from "./copies";

let home: string, events = 1, exports = 0;
const event = (n: number) => ({ uuid: `${n}`, session_id: "s", ts: "2026-01-01T00:00:00Z", kind: "prompt", text: crypto.randomUUID(), project: "p", machine: "m" });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
	const { pathname, searchParams } = new URL(request.url);
	if (pathname === "/x/export" && searchParams.get("part") === "events") { exports++; return Response.json({ rows: Array.from({ length: events }, (_, n) => event(n)), next: null }); }
	if (pathname === "/x/export") return Response.json({ rows: [], next: null });
	return Response.json({ folders: [], pinned: [], project_tags: [], rates: [], restored: null, sessions: [{ last_ts: "2026-01-01T00:00:00Z" }] });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
beforeAll(async () => { home = await mkdtemp(join(tmpdir(), "xm-copies-")); });
afterAll(async () => { await server.stop(true); await rm(home, { recursive: true }); });

async function run(script: string, ...args: string[]) {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", script), ...args], { env: { PATH: process.env.PATH!, HOME: home, XM_URL: config.url, XM_TOKEN: "t" }, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
}
const copies = async (dir = join(home, ".extra-memory/copies")) => (await readdir(dir)).filter((n) => n.startsWith("extra-memory-")).sort();

test("keeps the newest 3, and an older one that holds far more", async () => {
	const dir = join(home, "keep");
	for (const [day, size] of [[1, 100_000], [2, 10], [3, 10], [4, 10]]) await Bun.write(join(dir, `extra-memory-2026010${day}T000000Z.jsonl.gz`), "x".repeat(size!));
	const file = await makeCopy(config, null, dir);
	expect(await copies(dir)).toEqual(["extra-memory-20260101T000000Z.jsonl.gz", "extra-memory-20260103T000000Z.jsonl.gz", "extra-memory-20260104T000000Z.jsonl.gz", file!.split("/").at(-1)!]);
	events = 0; // a memory that lost its data pushes out nothing
	expect(await makeCopy(config, null, dir)).toBeNull();
	expect(await copies(dir)).toHaveLength(4);
	events = 1;
});
test("on saves a copy at once, and the pass after an AI turn makes the next one a day later", async () => {
	await run("client/ingest.ts", "--recent");
	expect(exports).toBe(2); // of the test before: it is off
	expect(await run("cli/main.ts", "copies", "on")).toMatchObject({ code: 0, out: expect.stringContaining("Saved a copy of the whole memory") });
	const [first] = await copies(), pass = async () => { await rm(join(home, ".extra-memory/recent.stamp"), { force: true }); return run("client/ingest.ts", "--recent"); };
	await pass();
	expect(await copies()).toEqual([first!]);
	const day = Date.now() / 1000 - 90_000;
	await utimes(join(home, ".extra-memory/copies", first!), day, day);
	await Bun.sleep(1100); // the name holds the second
	expect((await pass()).code).toBe(0);
	expect(await copies()).toHaveLength(2);
	expect((await run("cli/main.ts", "copies")).out).toContain((await copies())[1]!);
	expect((await run("cli/main.ts", "doctor")).out).toContain("OK: the newest copy of the whole memory");
	for (const name of await copies()) await utimes(join(home, ".extra-memory/copies", name), day - 8 * 86_400, day - 8 * 86_400);
	expect((await run("cli/main.ts", "doctor")).out).toContain("Problem: The newest copy of the memory on this machine is 9 days old");
	await run("cli/main.ts", "copies", "off");
	await rm(join(home, ".extra-memory/copies/started"));
	await pass();
	expect(await copies()).toHaveLength(2);
}, 30_000);
test("copies can be encrypted, and the machine that runs the memory has none", async () => {
	await Bun.write(join(home, "password"), "correct horse battery\n");
	expect((await run("cli/main.ts", "copies", "on", "--password-file", join(home, "password"))).out).toContain("They are encrypted");
	expect((await copies()).at(-1)).toEndWith(".enc");
	expect((await run("cli/main.ts", "copies", "on", "--password-file", join(home, "none"))).code).toBe(1);
	expect((await run("cli/main.ts", "copies", "maybe")).code).toBe(2);
	await Bun.write(join(home, ".extra-memory/db/x"), "");
	expect(await run("cli/main.ts", "copies", "on")).toMatchObject({ code: 2, err: expect.stringContaining("This machine runs the memory") });
}, 30_000);
