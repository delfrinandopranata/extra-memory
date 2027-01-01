/** Whether the machine that runs the memory still makes backups. A schedule that fails does so silently, in a log. */
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { STATE_DIR } from "../client/common";
import { isSetting, readExport } from "../server/transfer";
import { DATABASE, settingsIn } from "./service";

const REPO = resolve(import.meta.dir, "..");
const NAME = /^extra-memory-\d{8}.*\.(dump|jsonl\.gz)(\.enc)?$/; // of backup.sh, and of the memory itself
const DAY = 86_400_000;

const units = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user"), agents = () => join(homedir(), "Library", "LaunchAgents");
const read = (file: string) => Bun.file(file).text().catch(() => "");

/** What the memory's service file sets. */
export const serviceSettings = async () => settingsIn(await read(join(agents(), "com.extra-memory.server.plist")) || await read(join(units(), "extra-memory.service")));

/** Every place that can name the folder, in the order in which backup.sh and the memory use them. */
export async function backupFolder(): Promise<string> {
	if (process.env.XM_BACKUP_DIR) return process.env.XM_BACKUP_DIR;
	const set = existsSync(DATABASE) ? await serviceSettings() : settingsIn(await read(join(agents(), "com.extra-memory-backup.plist")) || await read(join(units(), "extra-memory-backup.service")));
	if (set.XM_BACKUP_DIR) return set.XM_BACKUP_DIR;
	const line = existsSync(DATABASE) ? undefined : (await read(join(REPO, ".secrets.env"))).match(/^(?:export )?XM_BACKUP_DIR=(["']?)(.+)\1\s*$/m)?.[2];
	return line?.replace(/^~(?=\/)|\$HOME\b|\$\{HOME\}/g, homedir()) ?? join(STATE_DIR, "backups");
}

export interface Newest { file: string; time: number; bytes: number }
export async function newestBackup(dir: string, kind = NAME): Promise<Newest | null> {
	let newest: Newest | null = null;
	for (const name of await readdir(dir).catch(() => [] as string[])) {
		if (!NAME.test(name) || !kind.test(name)) continue;
		const file = join(dir, name), { mtimeMs: time, size: bytes } = await stat(file);
		if (newest === null || time > newest.time) newest = { file, time, bytes };
	}
	return newest;
}

/** Null on a machine that does not run the memory: its backups are elsewhere. */
export async function checkBackups(now = Date.now()): Promise<{ newest: Newest | null; ok?: string; problem?: string } | null> {
	const builtIn = existsSync(DATABASE);
	if (!builtIn && !existsSync(join(REPO, ".secrets.env"))) return null;
	const dir = await backupFolder(), newest = await newestBackup(dir);
	const fix = builtIn ? "The memory makes one every day while it runs, so see its log: docs/how-to/fix-problems.md" : "Make one with ./backup.sh, and one every day with ./backup.sh --schedule";
	if (newest === null) return { newest, problem: `There is no backup in ${dir}. ${fix}` };
	const days = Math.floor((now - newest.time) / DAY);
	if (days >= 2) return { newest, problem: `The newest backup is ${days} days old: ${newest.file}. ${fix}` };
	return { newest, ok: `the newest backup is from ${new Date(newest.time).toISOString().slice(0, 16).replace("T", " ")} UTC (${(newest.bytes / 1e6).toFixed(1)} MB): ${newest.file}` };
}

/** Reads a backup from the first line to the last, as a restore would. */
export async function readBackup(file: string, passwordFile?: string): Promise<{ file: string; events?: number; ok?: string; skipped?: string; problem?: string }> {
	if (/\.dump(\.enc)?$/.test(file)) return { file, skipped: `${file} is a dump of Postgres, which only pg_restore reads` };
	let events = 0, lists = 0;
	try {
		for await (const { part, rows } of readExport(file, passwordFile)) if (!isSetting(part)) { if (part === "events") events += rows.length; else if (part === "lists") lists += rows.length; }
	} catch (error) { return { file, problem: `${file} cannot be read back: ${(error as Error).message}` }; }
	return { file, events, ok: `${file} can be read back in full: ${events} events and ${lists} list entries.` };
}

/** The file with the password of the daily backups of this machine. */
export const backupPassword = async () => process.env.XM_BACKUP_PASSWORD_FILE || (await serviceSettings()).XM_BACKUP_PASSWORD_FILE;
