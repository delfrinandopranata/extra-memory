/** Export and import through the API, so they work on any connected machine and with either database. */
import { existsSync, statSync } from "node:fs";
import { api, type ClientConfig } from "../client/common";
import type { XmEvent } from "../client/events";
import { validEvent } from "../server/event";
import { passwordFrom } from "../server/encrypt";
import { type Counts, endsOf, isSetting, type Page, type Part, readExport, writeExport } from "../server/transfer";
import { APPS, hasChats, isChatExport, readChats, type Source } from "./chats";
import { importMarkdown, markdownIn } from "./markdown";
import { savedRates } from "./rates";
import { projectTags } from "./tag";
import { OldMemoryError, UsageError } from "./usage";

/** A problem with the file itself, not with the API. */
export class FileError extends Error {}

const TIMEOUT_MS = 120_000;
export const exportName = () => `extra-memory-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}.jsonl.gz`;
const words = (n: Counts) => `${n.events} events, ${n.lists} list entries and ${n.deleted} ids of deleted sessions`;
const howSafe = (encrypted: boolean) => (encrypted ? "It is encrypted. Without the password nobody can read it, so keep that somewhere else too."
	: "Anyone who has this file can read your memory. To encrypt it, add --password-file");

/** Problems with the password file are the user's to fix, not the API's. */
const passwordOf = (file: string) => passwordFrom(file).catch((error: Error) => { throw new FileError(error.message); });

/** The tags that new sessions of a project get, each as `<tag> <project>`. */
const newTagsOf = async (config: ClientConfig, project?: string) => (await projectTags(config, project)).map((r) => `${r.tag} ${r.project}`);

export async function exportTo(config: ClientConfig, file: string, force: boolean, passwordFile?: string) {
	const password = passwordFile ? await passwordOf(passwordFile) : undefined;
	if (!force && existsSync(file)) throw new FileError(`${file} exists. Add --force to replace it.`);
	const { folders } = await api<{ folders: string[] }>(config, "/x/projects", { timeoutMs: TIMEOUT_MS });
	// A memory from before 2.23.0 has no private folders, and one from before 2.36.0 no pins.
	const orNone = <T>(none: T) => (error: unknown): T => {
		if (/ 404: /.test(String(error))) return none;
		throw error;
	};
	const hidden = await api<{ folders: string[] }>(config, "/x/private", { timeoutMs: TIMEOUT_MS }).catch(orNone({ folders: [] }));
	const { pinned } = await api<{ pinned: { session_id: string; until?: string | null }[] }>(config, "/x/pins", { timeoutMs: TIMEOUT_MS }).catch(orNone({ pinned: [] }));
	const counts = await writeExport(file, (part, after) =>
		api<Page>(config, `/x/export?${new URLSearchParams({ part, ...(after === null ? {} : { after }) })}`, { timeoutMs: TIMEOUT_MS }), folders, password, hidden.folders, pinned.map((s) => s.session_id).reverse(), endsOf(pinned), await newTagsOf(config), [...await savedRates(config)].map(([tag, rate]) => `${tag} ${rate}`));
	return { data: { file, encrypted: password !== undefined, ...counts }, text: `Saved ${words(counts)} to ${file}\n${howSafe(password !== undefined)}` };
}

/** Only one project, to give to someone or to move. It holds nothing about others: no folder settings, and no ids of deleted sessions. */
export async function exportProject(config: ClientConfig, project: string, file: string, force: boolean, passwordFile?: string) {
	const password = passwordFile ? await passwordOf(passwordFile) : undefined;
	if (!force && existsSync(file)) throw new FileError(`${file} exists. Add --force to replace it.`);
	const page = async (part: Part, after: string | null) => {
		const found = await api<Page & { project?: string }>(config, `/x/export?${new URLSearchParams({ part, project, ...(after === null ? {} : { after }) })}`, { timeoutMs: TIMEOUT_MS });
		// A memory from before 2.40.0 passes over the project, and gives everything.
		if (found.project !== project) throw new OldMemoryError();
		return found;
	};
	// Before anything is written: a mistyped name must not replace a good file.
	if ((await page("events", null)).rows.length + (await page("lists", null)).rows.length === 0) throw new FileError(`Nothing is stored for project ${project}, so there is no file.\nFind names with: extra-memory projects`);
	const { pinned } = await api<{ pinned: { session_id: string; until?: string | null }[] }>(config, `/x/pins?${new URLSearchParams({ project })}`, { timeoutMs: TIMEOUT_MS });
	const { events, lists } = await writeExport(file, page, [], password, [], pinned.map((s) => s.session_id).reverse(), endsOf(pinned), await newTagsOf(config, project));
	return { data: { file, project, encrypted: password !== undefined, events, lists }, text: `Saved project ${project}, ${events} events and ${lists} list entries, to ${file}\n${howSafe(password !== undefined)}` };
}

/** Only the sessions with one tag or with work in a time, of every project or of one, for example for a client. Lists, pins and settings belong to no session, so there are none. */
export async function exportSessions(config: ClientConfig, only: { tag?: string; project?: string; since?: string; until?: string }, file: string, force: boolean, passwordFile?: string) {
	const password = passwordFile ? await passwordOf(passwordFile) : undefined;
	if (!force && existsSync(file)) throw new FileError(`${file} exists. Add --force to replace it.`);
	let { tag, since, until } = only;
	const { project } = only;
	const page = async (part: Part, after: string | null): Promise<Page> => {
		const asked = { part, tag, project, since, until, after: after ?? undefined };
		const found = await api<Page & { tag?: string; since?: string; until?: string }>(config, `/x/export?${new URLSearchParams(Object.entries(asked).filter((e): e is [string, string] => e[1] !== undefined))}`, { timeoutMs: TIMEOUT_MS });
		// A memory from before 2.162.0 passes over the tag, and one from before 2.178.0 over the time, and gives everything.
		if ((tag !== undefined && !found.tag) || (since !== undefined && !found.since) || (until !== undefined && !found.until)) throw new OldMemoryError();
		({ tag, since, until } = found); // "7d ago" is the same moment for every page
		return found;
	};
	const empty = (await page("events", null)).rows.length === 0, day = (ts: string) => `${ts.slice(0, 16).replace("T", " ")} UTC`;
	const which = [...(project === undefined ? [] : [`of project ${project}`]), ...(tag ? [`with the tag #${tag}`] : []), ...(since ? [`with work since ${day(since)}`] : []), ...(until ? [`${since ? "and " : "with work "}before ${day(until)}`] : [])].join(" ");
	if (empty) throw new FileError(`There is no session ${which}, so there is no file.${tag ? "\nSee all tags with: extra-memory tag" : ""}`);
	const { events } = await writeExport(file, page, [], password);
	return { data: { file, ...(tag ? { tag } : {}), ...(project === undefined ? {} : { project }), ...(since ? { since } : {}), ...(until ? { until } : {}), encrypted: password !== undefined, events }, text: `Saved the sessions ${which}, ${events} events, to ${file}\n${howSafe(password !== undefined)}` };
}

const BATCH = 1000;

/** The chats of an AI app. Like a memory file, it is read to its end before anything is sent. */
async function importChats(config: ClientConfig, file: string, project: string | undefined, dryRun: boolean) {
	const sources = new Set<Source>();
	let conversations = 0, events = 0, added = 0, sent = false;
	const each = async (use: (events: XmEvent[]) => Promise<void> | void) => {
		try {
			for await (const chats of readChats(file, project)) {
				sources.add(chats.source);
				if (!sent) conversations += chats.conversations;
				await use(chats.events.filter(validEvent));
			}
		} catch (error) {
			if (sent) throw error;
			throw new FileError(`${file}: ${(error as Error).message}\nNothing was imported.`);
		}
	};
	await each((found) => { events += found.length; });
	const holds = `${conversations} chats with ${events} prompts, replies and tool calls`;
	const data = () => ({ file, dry_run: dryRun, sources: [...sources], conversations, read: { events }, added: { events: added } });
	if (dryRun || events === 0) return { data: data(), text: `The export is valid. It holds ${holds}. Nothing was imported.` };
	sent = true;
	await each(async (found) => {
		for (let i = 0; i < found.length; i += BATCH) added += (await api<{ inserted: number }>(config, "/x/ingest", { body: { events: found.slice(i, i + BATCH) }, timeoutMs: TIMEOUT_MS })).inserted;
	});
	return { data: data(), text: `Read ${holds}.\nAdded ${added}. The rest was already there, or belongs to deleted sessions.\nFind them with: extra-memory search <words> --project ${project ?? [...sources][0]}` };
}

/** Reads the whole file before it sends anything, so that a file with a mistake changes nothing. */
export async function importFrom(config: ClientConfig, file: string, passwordFile?: string, dryRun = false, project?: string) {
	if (!existsSync(file)) throw new FileError(`There is no file ${file}`);
	if (project !== undefined && (!project.trim() || project.trim() === "*")) throw new UsageError("--project must name one project");
	if (!statSync(file).isDirectory() || !hasChats(file)) {
		const notes = markdownIn(file);
		if (notes.length > 0) return importMarkdown(config, file, notes, project?.trim(), dryRun);
	}
	if (await isChatExport(file)) return importChats(config, file, project?.trim(), dryRun);
	if (project !== undefined) throw new UsageError(`--project only applies to Markdown files and the chats of ${APPS}: a memory file names its projects itself`);
	if (passwordFile) await passwordOf(passwordFile);
	const read: Counts = { deleted: 0, lists: 0, events: 0 }, added: Counts = { ...read };
	const holds: Counts = { ...read };
	try { for await (const { part, rows } of readExport(file, passwordFile)) if (!isSetting(part)) holds[part] += rows.length; } catch (error) {
		throw new FileError(`${file}: ${(error as Error).message}\nNothing was imported.`);
	}
	if (dryRun) return { data: { file, dry_run: true, read: holds, added }, text: `The file is valid. It holds ${words(holds)}. Nothing was imported.` };
	let pinned: string[] = [], newTags: string[] = [], rates: string[] = [];
	const ends = new Map<string, string>();
	try {
		for await (const { part, rows } of readExport(file, passwordFile)) {
			if (part === "pinned_sessions") { pinned = rows; continue; }
			if (part === "project_tags") { newTags = rows; continue; }
			if (part === "tag_rates") { rates = rows; continue; }
			if (part === "pin_ends") { for (const row of rows) { const [until, ...id] = row.split(" "); ends.set(id.join(" "), until); } continue; }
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
		// After the events: a session of the file keeps the tags that it has there.
		for (const row of newTags) { const at = row.indexOf(" "); await api(config, "/x/project/tags", { body: { project: row.slice(at + 1), add: [row.slice(0, at)] }, timeoutMs: TIMEOUT_MS }); }
		// A rate that is set here stays as it is.
		const known = rates.length > 0 ? await savedRates(config) : new Map<string, number>();
		for (const row of rates) { const [tag, rate] = row.split(" "); if (!known.has(tag)) await api(config, "/x/tags/rates", { body: { tag, rate: Number(rate) }, timeoutMs: TIMEOUT_MS }); }
		// After the events: only a stored session can be pinned. One that was deleted here stays away.
		for (const id of pinned) {
			const until = ends.get(id);
			if (until !== undefined && !(Date.parse(until) > Date.now())) continue;
			await api(config, until === undefined ? "/x/pins" : "/x/pins/until", { body: { id, until }, timeoutMs: TIMEOUT_MS }).catch((error) => { if (!String(error).includes('404: {"error":"session not found"}')) throw error; });
		}
	} catch (error) {
		if (error instanceof Error && !error.message.startsWith("/x/") && !/connect|timed out|fetch/i.test(error.message)) throw new FileError(`${file}: ${error.message}`);
		throw error;
	}
	return { data: { file, dry_run: false, read, added }, text: `Read ${words(read)}.\nAdded ${words(added)}. The rest was already there, or belongs to deleted sessions or private folders.` };
}
