import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newestBackup } from "./backups";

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
