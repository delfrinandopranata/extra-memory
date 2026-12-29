/** Export and import through the API, so they work on any connected machine and with either database. */
import { existsSync } from "node:fs";
import { api, type ClientConfig } from "../client/common";
import { passwordFrom } from "../server/encrypt";
import { type Counts, isSetting, type Page, readExport, writeExport } from "../server/transfer";

/** A problem with the file itself, not with the API. */
export class FileError extends Error {}

const TIMEOUT_MS = 120_000;
export const exportName = () => `extra-memory-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}.jsonl.gz`;
const words = (n: Counts) => `${n.events} events, ${n.lists} list entries and ${n.deleted} ids of deleted sessions`;

/** Problems with the password file are the user's to fix, not the API's. */
const passwordOf = (file: string) => passwordFrom(file).catch((error: Error) => { throw new FileError(error.message); });

export async function exportTo(config: ClientConfig, file: string, force: boolean, passwordFile?: string) {
	const password = passwordFile ? await passwordOf(passwordFile) : undefined;
	if (!force && existsSync(file)) throw new FileError(`${file} exists. Add --force to replace it.`);
	const { folders } = await api<{ folders: string[] }>(config, "/x/projects", { timeoutMs: TIMEOUT_MS });
	// A memory from before 2.23.0 has no private folders, and one from before 2.34.0 no pins.
	const orNone = <T>(none: T) => (error: unknown): T => {
		if (/ 404: /.test(String(error))) return none;
		throw error;
	};
	const hidden = await api<{ folders: string[] }>(config, "/x/private", { timeoutMs: TIMEOUT_MS }).catch(orNone({ folders: [] }));
	const { pinned } = await api<{ pinned: { session_id: string }[] }>(config, "/x/pins", { timeoutMs: TIMEOUT_MS }).catch(orNone({ pinned: [] }));
	const counts = await writeExport(file, (part, after) =>
		api<Page>(config, `/x/export?${new URLSearchParams({ part, ...(after === null ? {} : { after }) })}`, { timeoutMs: TIMEOUT_MS }), folders, password, hidden.folders, pinned.map((s) => s.session_id).reverse());
	return { data: { file, encrypted: password !== undefined, ...counts }, text: `Saved ${words(counts)} to ${file}\n${password === undefined
		? "Anyone who has this file can read your memory. To encrypt it, add --password-file" : "It is encrypted. Without the password nobody can read it, so keep that somewhere else too."}` };
}

/** Reads the whole file before it sends anything, so that a file with a mistake changes nothing. */
export async function importFrom(config: ClientConfig, file: string, passwordFile?: string, dryRun = false) {
	if (!existsSync(file)) throw new FileError(`There is no file ${file}`);
	if (passwordFile) await passwordOf(passwordFile);
	const read: Counts = { deleted: 0, lists: 0, events: 0 }, added: Counts = { ...read };
	const holds: Counts = { ...read };
	try { for await (const { part, rows } of readExport(file, passwordFile)) if (!isSetting(part)) holds[part] += rows.length; } catch (error) {
		throw new FileError(`${file}: ${(error as Error).message}\nNothing was imported.`);
	}
	if (dryRun) return { data: { file, dry_run: true, read: holds, added }, text: `The file is valid. It holds ${words(holds)}. Nothing was imported.` };
	let pinned: string[] = [];
	try {
		for await (const { part, rows } of readExport(file, passwordFile)) {
			if (part === "pinned_sessions") { pinned = rows; continue; }
			if (part === "project_folders" || part === "private_folders") {
				const path = part === "project_folders" ? "/x/projects" : "/x/private";
				const { folders } = await api<{ folders: string[] }>(config, path, { timeoutMs: TIMEOUT_MS });
				await api(config, path, { body: { folders: [...folders, ...rows] }, timeoutMs: TIMEOUT_MS });
				continue;
			}
			const reply = part === "events" ? await api<{ inserted: number }>(config, "/x/ingest", { body: { events: rows }, timeoutMs: TIMEOUT_MS })
				: await api<{ inserted: number }>(config, "/x/import", { body: { part, rows }, timeoutMs: TIMEOUT_MS });
			read[part] += rows.length;
			added[part] += reply.inserted;
		}
		// After the events: only a stored session can be pinned. One that was deleted here stays away.
		for (const id of pinned) {
			await api(config, "/x/pins", { body: { id }, timeoutMs: TIMEOUT_MS }).catch((error) => { if (!String(error).includes('404: {"error":"session not found"}')) throw error; });
		}
	} catch (error) {
		if (error instanceof Error && !error.message.startsWith("/x/") && !/connect|timed out|fetch/i.test(error.message)) throw new FileError(`${file}: ${error.message}`);
		throw error;
	}
	return { data: { file, dry_run: false, read, added }, text: `Read ${words(read)}.\nAdded ${words(added)}. The rest was already there, or belongs to deleted sessions or private folders.` };
}
