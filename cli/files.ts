/** Export and import through the API, so they work on any connected machine and with either database. */
import { existsSync } from "node:fs";
import { api, type ClientConfig } from "../client/common";
import { type Counts, type Page, readExport, writeExport } from "../server/transfer";

/** A problem with the file itself, not with the API. */
export class FileError extends Error {}

const TIMEOUT_MS = 120_000;
export const exportName = () => `extra-memory-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}.jsonl.gz`;
const words = (n: Counts) => `${n.events} events, ${n.lists} list entries and ${n.deleted} ids of deleted sessions`;

export async function exportTo(config: ClientConfig, file: string, force: boolean) {
	if (!force && existsSync(file)) throw new FileError(`${file} exists. Add --force to replace it.`);
	const counts = await writeExport(file, (part, after) =>
		api<Page>(config, `/x/export?${new URLSearchParams({ part, ...(after === null ? {} : { after }) })}`, { timeoutMs: TIMEOUT_MS }));
	return { data: { file, ...counts }, text: `Saved ${words(counts)} to ${file}\nAnyone who has this file can read your memory.` };
}

export async function importFrom(config: ClientConfig, file: string) {
	if (!existsSync(file)) throw new FileError(`There is no file ${file}`);
	const read: Counts = { deleted: 0, lists: 0, events: 0 }, added: Counts = { ...read };
	try {
		for await (const { part, rows } of readExport(file)) {
			const reply = part === "events" ? await api<{ inserted: number }>(config, "/x/ingest", { body: { events: rows }, timeoutMs: TIMEOUT_MS })
				: await api<{ inserted: number }>(config, "/x/import", { body: { part, rows }, timeoutMs: TIMEOUT_MS });
			read[part] += rows.length;
			added[part] += reply.inserted;
		}
	} catch (error) {
		if (error instanceof Error && !error.message.startsWith("/x/") && !/connect|timed out|fetch/i.test(error.message)) throw new FileError(`${file}: ${error.message}`);
		throw error;
	}
	return { data: { file, read, added }, text: `Read ${words(read)}.\nAdded ${words(added)}. The rest was already there, or belongs to deleted sessions.` };
}
