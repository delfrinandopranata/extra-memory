/** `extra-memory undelete`: brings deleted sessions back from the backups, or the copies, that this machine still has. */
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { type Page, readExport } from "../server/transfer";
import { backupFolder, backupPassword } from "./backups";
import { checkCopies, COPIES } from "./copies";
import { FileError } from "./files";
import { line } from "./recap";
import { InputError, OldMemoryError, UsageError } from "./usage";

const TIMEOUT_MS = 120_000, BATCH = 1000, SHOWN = 50;
const NAME = /^extra-memory-\d{8}T\d{6}Z\.jsonl\.gz(\.enc)?$/;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
type Row = Record<string, unknown>;
interface Found { session_id: string; project: string; last_ts: string; first_prompt: string | null; events: Row[]; file: string }

/** The daily backups and copies in some folders, the newest first. */
async function filesIn(folders: string[]): Promise<string[]> {
	const files = (await Promise.all([...new Set(folders)].map(async (dir) => (await readdir(dir).catch(() => [] as string[])).filter((n) => NAME.test(n)).map((n) => join(dir, n))))).flat();
	return files.sort((a, b) => basename(b).localeCompare(basename(a)));
}

/** The sessions in the newest file that has them. A file is read only while some are missing. */
async function look(files: string[], wanted: Set<string>, passwords: (string | undefined)[]): Promise<{ found: Found[]; problems: string[] }> {
	const missing = new Set(wanted), found: Found[] = [], problems: string[] = [];
	for (const file of files) {
		if (missing.size === 0) break;
		const here = new Map<string, Row[]>();
		let problem: string | undefined;
		// The backups and the copies can have two passwords.
		for (const password of passwords) {
			here.clear();
			problem = undefined;
			try {
				for await (const { part, rows } of readExport(file, password)) if (part === "events") for (const row of rows) {
					const id = String((row as Row).session_id);
					if (missing.has(id)) here.set(id, [...(here.get(id) ?? []), row as Row]);
				}
				break;
			} catch (error) { problem = `${file}: ${(error as Error).message}`; }
		}
		if (problem !== undefined) { problems.push(problem); continue; }
		for (const [session_id, events] of here) {
			missing.delete(session_id);
			const sorted = events.sort((a, b) => Date.parse(String(a.ts)) - Date.parse(String(b.ts))), named = sorted.find((e) => e.tool === "session_name") ?? sorted.find((e) => e.kind === "prompt");
			found.push({ session_id, project: String(sorted[0]!.project), last_ts: new Date(String(sorted.at(-1)!.ts)).toISOString(), first_prompt: named ? String(named.text) : null, events: sorted, file });
		}
	}
	return { found, problems };
}

/** The deleted sessions, the last deleted first. */
async function deleted(config: ClientConfig): Promise<Map<string, string>> {
	const rows: { session_id: string; deleted_at: string }[] = [];
	for (let after: string | null = null, more = true; more;) {
		const page: Page = await api<Page>(config, `/x/export?${new URLSearchParams({ part: "deleted", ...(after === null ? {} : { after }) })}`, { timeoutMs: TIMEOUT_MS });
		rows.push(...page.rows as unknown as typeof rows);
		after = page.next;
		more = after !== null;
	}
	return new Map(rows.sort((a, b) => Date.parse(b.deleted_at) - Date.parse(a.deleted_at)).map((r) => [r.session_id, new Date(r.deleted_at).toISOString()]));
}

export async function undelete(config: ClientConfig, ids: string[], only: { project?: string; from?: string; passwordFile?: string; dryRun?: boolean }, folders?: string[]) {
	if (ids.length > 0 && only.project !== undefined) throw new UsageError("give session ids or --project, not both");
	if (only.project !== undefined && (!only.project.trim() || only.project.trim() === "*")) throw new UsageError("--project must name one project");
	const gone = await deleted(config);
	const whole = ids.map((id) => {
		const matches = gone.has(id) ? [id] : [...gone.keys()].filter((g) => g.startsWith(id));
		if (!id.trim() || matches.length !== 1) throw new InputError(matches.length === 0 || !id.trim() ? `No deleted session has the id ${id}.\nSee those that can come back with: extra-memory undelete` : `${matches.length} deleted sessions begin with ${id}. Give more of the id.`);
		return matches[0]!;
	});
	if (gone.size === 0) return { data: { sessions: [], restored: 0 }, text: "No session was deleted." };
	if (only.from !== undefined && !existsSync(only.from)) throw new FileError(`There is no file ${only.from}`);
	const where = folders ?? [await backupFolder(), COPIES], files = only.from === undefined ? await filesIn(where) : [resolve(only.from)];
	if (files.length === 0) throw new InputError("This machine has no backup of the memory. Run this on the machine that runs it, or name a backup or an export with --from <file>");
	const passwords = only.passwordFile !== undefined ? [only.passwordFile] : [...new Set([await backupPassword(), (await checkCopies())?.passwordFile])];
	const all = await look(files, whole.length > 0 ? new Set(whole) : new Set(gone.keys()), passwords), problems = all.problems.map((p) => `Could not read ${p}`);
	const place = new Map([...gone.keys()].map((id, n) => [id, n])), found = all.found.filter((f) => only.project === undefined || f.project === only.project.trim()).sort((a, b) => place.get(a.session_id)! - place.get(b.session_id)!);
	const about = found.map(({ events, ...f }) => ({ ...f, deleted_at: gone.get(f.session_id)!, events: events.length }));
	const shown = about.slice(0, SHOWN).map((s) => `${s.deleted_at.slice(0, 16).replace("T", " ")}  ${s.project}  ${count(s.events, "event")}\n  ${line(s.first_prompt ?? "", 160)}\n  session ${s.session_id}`);
	const list = [...shown, ...(about.length > SHOWN ? [`and ${about.length - SHOWN} more`] : [])], missing = whole.filter((id) => !found.some((f) => f.session_id === id));
	if (found.length === 0 || missing.length > 0) {
		const text = [missing.length > 0 ? `No backup on this machine holds ${missing.join(", ")}` : only.project !== undefined ? `No backup on this machine holds a deleted session of project ${only.project}` : `${count(gone.size, "session")} ${gone.size === 1 ? "was" : "were"} deleted, and no backup on this machine holds ${gone.size === 1 ? "it" : "one of them"}`, ...problems].join(".\n");
		if (whole.length > 0 || only.project !== undefined) throw new InputError(text);
		return { data: { sessions: [], restored: 0 }, text };
	}
	if (whole.length === 0 && only.project === undefined) return { data: { sessions: about, restored: 0 }, text: [`Deleted sessions that can come back (time of deletion, UTC)`, ...list, ...problems, "Bring one back with: extra-memory undelete <id>"].join("\n") };
	if (only.dryRun) return { data: { sessions: about, restored: 0, dry_run: true }, text: ["Would bring back:", ...list, ...problems].join("\n") };
	await api(config, "/x/undelete", { body: { sessions: found.map((f) => f.session_id) }, timeoutMs: TIMEOUT_MS }).catch((error) => { throw / 404: /.test(String(error)) ? new OldMemoryError() : error; });
	let restored = 0;
	const events = found.flatMap((f) => f.events);
	try {
		for (let i = 0; i < events.length; i += BATCH) restored += (await api<{ inserted: number }>(config, "/x/ingest", { body: { events: events.slice(i, i + BATCH) }, timeoutMs: TIMEOUT_MS })).inserted;
	} catch (error) { throw new FileError(`${(error as Error).message}\nOnly a part is back. Add the rest with: extra-memory import ${found[0]!.file}`); }
	return { data: { sessions: about, restored }, text: [`Brought back ${count(found.length, "session")} (${restored} of ${count(events.length, "event")}), as ${found.length === 1 ? "it was" : "they were"} in the newest backup with ${found.length === 1 ? "it" : "them"}:`, ...list, ...(restored < events.length ? ["The rest was stored already, or is from a private folder."] : []), ...problems].join("\n") };
}
