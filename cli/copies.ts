/**
 * `extra-memory copies`: a machine that uses the memory of another one keeps a daily export of all of it, so that losing the
 * host does not lose the memory. The pass that runs after an AI tool finishes a turn makes the copy, so it needs no schedule.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { STATE_DIR, type ClientConfig } from "../client/common";
import { checkBackups, newestBackup } from "./backups";
import { exportName, exportTo } from "./files";
import { UsageError } from "./usage";

export const SETTING = join(STATE_DIR, "copies.json"), COPIES = join(STATE_DIR, "copies");
const KEEP = 3, DAY = 86_400_000, RETRY = 30 * 60_000;
/** A machine that nobody uses makes no copy, so a few days say nothing. */
const OLD_DAYS = 7;
const NAME = /^extra-memory-\d{8}T\d{6}Z\.jsonl\.gz(\.enc)?$/;

interface Setting { password_file: string | null }
const setting = async (): Promise<Setting | null> => (existsSync(SETTING) ? await Bun.file(SETTING).json() as Setting : null);

/** Saves a copy and removes older ones. Null when the memory is empty: it lost its data, and must not push out the good copies. */
export async function makeCopy(config: ClientConfig, passwordFile: string | null, dir = COPIES): Promise<string | null> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const file = join(dir, `${exportName()}${passwordFile ? ".enc" : ""}`);
	// Under another name first, so that an empty export never replaces a good copy of the same second.
	const fresh = `${file}.partial`;
	const { data } = await exportTo(config, fresh, true, passwordFile ?? undefined);
	if (data.events + data.lists === 0) { await rm(fresh); return null; }
	await rename(fresh, file);
	const { size } = await stat(file);
	for (const name of (await readdir(dir)).filter((n) => NAME.test(n)).sort().slice(0, -KEEP)) {
		// More than twice as large: the host may have lost a part, so a person decides about this one.
		if ((await stat(join(dir, name))).size <= 2 * size) await rm(join(dir, name));
	}
	return file;
}

/** Makes a copy when the newest one is a day old. Many passes can start at once: the first one takes it, and the next try is half an hour later. */
export async function copyIfDue(config: ClientConfig, now = Date.now()): Promise<string | null> {
	const on = await setting();
	if (on === null || now - ((await newestBackup(COPIES))?.time ?? 0) < DAY) return null;
	const stamp = join(COPIES, "started");
	await mkdir(COPIES, { recursive: true, mode: 0o700 });
	const age = now - await stat(stamp).then((s) => s.mtimeMs, () => 0);
	if (age < RETRY) return null;
	await rm(stamp, { force: true });
	try { await writeFile(stamp, "", { flag: "wx" }); } catch { return null; }
	// A pass that was stopped halfway leaves its file.
	for (const name of await readdir(COPIES)) if (name.endsWith(".partial")) await rm(join(COPIES, name), { force: true });
	return makeCopy(config, on.password_file);
}

/** For doctor. Null when this machine keeps no copies. */
export async function checkCopies(now = Date.now()): Promise<{ file?: string; passwordFile?: string; ok?: string; problem?: string } | null> {
	const on = await setting();
	if (on === null) return null;
	const newest = await newestBackup(COPIES), days = newest ? Math.floor((now - newest.time) / DAY) : Infinity;
	const about = { file: newest?.file, passwordFile: on.password_file ?? undefined };
	if (newest && days < OLD_DAYS) return { ...about, ok: `the newest copy of the whole memory on this machine is from ${new Date(newest.time).toISOString().slice(0, 16).replace("T", " ")} UTC: ${newest.file}` };
	return { ...about, problem: `${newest ? `The newest copy of the memory on this machine is ${days} days old` : `This machine has no copy of the memory in ${COPIES}`}. Make one now with: extra-memory copies on` };
}

export async function copies(config: ClientConfig, action: string | undefined, passwordFile: string | undefined) {
	if (action !== undefined && action !== "on" && action !== "off") throw new UsageError("usage: extra-memory copies [on|off]");
	if (passwordFile !== undefined && action !== "on") throw new UsageError("--password-file only applies to: extra-memory copies on");
	if (action === "off") {
		await rm(SETTING, { force: true });
		return { data: { on: false, folder: COPIES }, text: `This machine makes no more copies.${existsSync(COPIES) ? ` Those that it has stay in ${COPIES}` : ""}` };
	}
	if (action === "on") {
		if (await checkBackups() !== null) throw new UsageError("This machine runs the memory, and makes backups of it already. Run this on another machine that uses it");
		const password_file = passwordFile === undefined ? (await setting())?.password_file ?? null : resolve(passwordFile);
		// The first copy shows that it works, before anything counts on it.
		const file = await makeCopy(config, password_file);
		await writeFile(SETTING, `${JSON.stringify({ password_file } satisfies Setting)}\n`, { mode: 0o600 });
		return { data: { on: true, folder: COPIES, newest: file, encrypted: password_file !== null }, text: [file === null ? "The memory is empty, so there is no copy yet." : `Saved a copy of the whole memory: ${file}`,
			`From now on this machine makes one every day on which you use an AI tool here, and keeps the newest ${KEEP}.`,
			password_file === null ? "Anyone who has these files can read your memory. To encrypt them, add --password-file" : "They are encrypted. Keep the password somewhere else too: without it nobody can read them."].join("\n") };
	}
	const on = await setting(), newest = await newestBackup(COPIES);
	return { data: { on: on !== null, folder: COPIES, newest: newest?.file ?? null, encrypted: Boolean(on?.password_file) }, text: [on ? "This machine keeps a daily copy of the whole memory." : "This machine keeps no copies of the memory. Turn them on with: extra-memory copies on",
		...(newest ? [`The newest one is from ${new Date(newest.time).toISOString().slice(0, 16).replace("T", " ")} UTC (${(newest.bytes / 1e6).toFixed(1)} MB): ${newest.file}`] : [])].join("\n") };
}
