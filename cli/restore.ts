/** Puts the newest backup in the place of a built-in database that no longer opens, for example after a power cut. */
import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DamagedError, lockFolder, openLocked, type Db } from "../server/db";
import { listen } from "../server/main";
import { readExport } from "../server/transfer";
import { migrateXm } from "../server/xm";
import { backupFolder, newestBackup, serviceSettings } from "./backups";
import { FileError, importFrom } from "./files";
import { DATABASE, STOPPED } from "./service";

const DAY = 86_400_000;
/** A machine that was offline when the backup was made can have sent older sessions after it. */
const MARGIN = 30 * DAY;

/** The service tries to start every 10 seconds and holds the lock for a moment then, so this waits for its turn. */
async function lock(): Promise<() => void> {
	for (let i = 0; ; i++) {
		try { return lockFolder(DATABASE); } catch {
			if (i === 20) throw new FileError("The memory is running, so its database is not damaged. To add what a backup holds, use: extra-memory import <file>");
			await Bun.sleep(250);
		}
	}
}

export async function restore(file: string | undefined, { force, dryRun, passwordFile }: { force: boolean; dryRun: boolean; passwordFile?: string }) {
	if (!existsSync(DATABASE)) throw new FileError("This machine does not run a memory with the built-in database. For Docker, see docs/how-to/back-up-and-restore.md");
	const folder = await backupFolder();
	const backup = file ? resolve(file) : (await newestBackup(folder, /\.jsonl\.gz(\.enc)?$/))?.file;
	if (!backup) throw new FileError(`There is no backup in ${folder}. Name another file: extra-memory restore <file>`);
	if (!existsSync(backup)) throw new FileError(`There is no file ${backup}`);
	const password = passwordFile ?? process.env.XM_BACKUP_PASSWORD_FILE ?? (await serviceSettings()).XM_BACKUP_PASSWORD_FILE;
	// Read it to its end before anything is changed. The oldest day without a backup starts at its last event.
	let newest = 0;
	try {
		for await (const { part, rows } of readExport(backup, password)) if (part === "events") for (const { ts } of rows) newest = Math.max(newest, Date.parse(String(ts)) || 0);
	} catch (error) { throw new FileError(`${backup}: ${(error as Error).message}`); }

	const unlock = await lock();
	const data = join(DATABASE, "postgres"), aside = join(DATABASE, `postgres-old-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`);
	let sql: Db | undefined;
	try {
		if (!force) {
			let damaged = !existsSync(data);
			if (!damaged) try { await (await openLocked(DATABASE)).close(); } catch (error) { if (!(error instanceof DamagedError)) throw error; damaged = true; }
			if (!damaged) throw new FileError("The database opens without an error, so nothing was changed. To add what a backup holds, use: extra-memory import <file>\nTo replace the database anyway, add --force");
		}
		if (dryRun) return { data: { ok: true, dry_run: true, backup, moved_to: null, events: 0 }, text: `would move ${data} to ${aside}\nwould restore ${backup}` };
		const moved = existsSync(data);
		if (moved) await rename(data, aside);
		try {
			sql = await openLocked(DATABASE);
			await migrateXm(sql, () => {});
			const token = crypto.randomUUID(), server = listen(sql, token, "127.0.0.1", 0);
			try {
				const config = { url: `http://127.0.0.1:${server.port}`, token };
				const { data: { added } } = await importFrom(config, backup, password);
				// Session files still hold what came after the backup. Every machine asks for this mark and sends its files again.
				const restored = { id: crypto.randomUUID(), since: new Date(Math.max(0, newest - MARGIN)).toISOString() };
				await sql`INSERT INTO xm.settings (key, value) VALUES ('restored', ${JSON.stringify(restored)}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
				await rm(STOPPED, { force: true });
				const days = Math.min(3650, Math.max(1, Math.ceil((Date.now() - newest + MARGIN) / DAY)));
				const ingest = Bun.spawn([process.execPath, resolve(import.meta.dir, "..", "client", "ingest.ts"), "--since-days", String(days)],
					{ env: { ...process.env, XM_URL: config.url, XM_TOKEN: token }, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
				const again = await ingest.exited === 0;
				const [{ n }] = await sql`SELECT count(*)::int AS n FROM xm.events`;
				return { data: { ok: true, dry_run: false, backup, moved_to: moved ? aside : null, events: n as number }, text: [
					`Restored ${backup}`,
					`The memory holds ${n} events: ${added.events} from the backup, and ${n - added.events} from session files of this machine that are newer.`,
					...(again ? [] : ["Some session files could not be read. See why with: bun client/ingest.ts --all"]),
					...(moved ? [`The old database is in ${aside}. Delete it when you no longer need it.`] : []),
					"Other machines send their newer sessions by themselves, the next time an AI tool is used there.",
					"A memory in the background starts by itself within a minute. Check it with: extra-memory doctor"].join("\n") };
			} finally { await server.stop(true); }
		} catch (error) {
			await sql?.close().catch(() => {});
			sql = undefined;
			await rm(data, { recursive: true, force: true });
			if (moved) await rename(aside, data);
			throw error;
		}
	} finally {
		await sql?.close();
		unlock();
	}
}
