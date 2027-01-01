import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn } from "../server/db";
import { dailyBackup } from "../server/transfer";
import { handleXm, migrateXm } from "../server/xm";
import { newestBackup, readBackup } from "./backups";

const HOUR = 3_600_000;
/** checkBackups as on a machine with this home folder. */
async function check(home: string, env: Record<string, string> = {}) {
	const proc = Bun.spawn([process.execPath, "-e", `const { checkBackups } = await import(${JSON.stringify(join(import.meta.dir, "backups.ts"))}); console.log(JSON.stringify(await checkBackups()))`],
		{ env: { PATH: process.env.PATH!, HOME: home, ...env }, stdout: "pipe" });
	return JSON.parse(await new Response(proc.stdout).text());
}

test("a missing or old backup is a problem, in the folder that the service uses", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-backups-")), chosen = join(home, "my backups");
	try {
		await mkdir(join(home, ".extra-memory/db"), { recursive: true });
		expect((await check(home)).problem).toContain(`no backup in ${join(home, ".extra-memory/backups")}`);
		await Bun.write(join(home, ".config/systemd/user/extra-memory.service"), `[Service]\nEnvironment="XM_BACKUP_DIR=${chosen}"\n`);
		const file = join(chosen, "extra-memory-20260101T000000Z.jsonl.gz.enc");
		await Bun.write(file, "x".repeat(200_000));
		expect((await check(home)).ok).toContain(`(0.2 MB): ${file}`);
		const old = (Date.now() - 73 * HOUR) / 1000;
		await utimes(file, old, old);
		expect((await check(home)).problem).toContain("3 days old");
		expect((await check(home, { XM_BACKUP_DIR: join(home, "other") })).problem).toContain("no backup in");
	} finally { await rm(home, { recursive: true, force: true }); }
}, 20_000);
test("only finished backups count", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-newest-"));
	for (const name of ["extra-memory-20260101-031700.dump", "extra-memory-20260102-031700.dump.partial", "before-upgrade.dump", "notes.txt"]) await Bun.write(join(dir, name), "x");
	expect((await newestBackup(dir))?.file).toBe(join(dir, "extra-memory-20260101-031700.dump"));
	expect(await newestBackup(join(dir, "none"))).toBeNull();
	await rm(dir, { recursive: true, force: true });
});
test("doctor --backups reads the newest backup to its end, with the password of the service", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-read-")), backups = join(home, ".extra-memory/backups"), password = join(home, "password");
	const sql = await openBuiltIn(join(home, ".extra-memory/db"));
	await migrateXm(sql);
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => { const { pathname } = new URL(request.url); return pathname === "/health" ? Response.json({ ok: true }) : handleXm(sql, request, pathname); } });
	const url = `http://127.0.0.1:${server.port}`;
	const doctor = async (...flags: string[]) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "doctor", "--json", ...flags], { stdout: "pipe", stderr: "ignore", env: { HOME: home, PATH: "/usr/bin:/bin", XM_URL: url, XM_TOKEN: "t" } });
		return JSON.parse(await new Response(proc.stdout).text());
	};
	try {
		await Bun.write(password, "a long enough password\n");
		await Bun.write(join(home, ".config/systemd/user/extra-memory.service"), `[Service]\nEnvironment="XM_BACKUP_PASSWORD_FILE=${password}"\n`);
		await fetch(`${url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: ["one", "two"].map((id) => ({ uuid: id, session_id: "s", project: "p", ts: new Date().toISOString(), kind: "prompt", text: id.repeat(5000), machine: "m" })) }) });
		const file = (await dailyBackup(sql, backups, Date.now(), 7, password))!;
		expect((await doctor()).backups_read).toBeUndefined();
		const good = await doctor("--backups");
		expect(good.backups_read).toEqual([{ file, ok: true, events: 2 }]);
		expect(good.problems.join()).not.toContain(file);
		expect((await readBackup(file)).problem).toContain("the file is encrypted");
		await Bun.write(file, (await Bun.file(file).bytes()).slice(0, -40));
		const cut = await doctor("--backups");
		expect(cut.backups_read).toEqual([{ file, ok: false, events: null }]);
		expect(cut.problems.join("\n")).toContain(`${file} cannot be read back: `);
		await rm(file);
		expect((await doctor("--backups")).problems.join("\n")).toContain("There is no backup or copy on this machine to read");
		expect(await readBackup("/b/extra-memory-20260101-031700.dump")).toMatchObject({ skipped: expect.stringContaining("pg_restore") });
	} finally { await server.stop(true); await sql.close(); await rm(home, { recursive: true, force: true }); }
}, 40_000);
