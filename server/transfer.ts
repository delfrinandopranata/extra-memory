/**
 * Export and import of the whole memory. The file is gzipped JSON lines: a head with the
 * folders that hold projects, those that are private and the pinned sessions, deleted session ids, list entries,
 * events, and an end line with the counts. With a password it is encrypted as a whole. Sessions are not in it: the API builds them from the events.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import type { Db } from "./db";
import { eventProblem, isTime, type IngestEvent } from "./event";
import { withTokens } from "./tokens";
import { decrypt, encrypt, isEncrypted, passwordFrom } from "./encrypt";

const PAGE = 1000;
export const PARTS = ["deleted", "lists", "events"] as const;
/** Lists of texts in the first line. */
export const SETTINGS = ["project_folders", "private_folders", "pinned_sessions", "pin_ends", "project_tags", "tag_rates"] as const;
/** Pins that end by themselves, as `<time> <id>`. */
export const endsOf = (pinned: { session_id: string; until?: string | null }[]) => pinned.flatMap((p) => (p.until ? [`${p.until} ${p.session_id}`] : []));
export type Setting = (typeof SETTINGS)[number];
export const isSetting = (part: Part | Setting): part is Setting => (SETTINGS as readonly string[]).includes(part);
export type Part = (typeof PARTS)[number];
export interface Page { rows: Record<string, unknown>[]; next: string | null }
export type Counts = Record<Part, number>;

/** With a tag: only the events of its sessions, without their other tags. Lists have no tag. With a project: only its lists and events. Ids of deleted sessions say nothing about their project, so there are none. */
export async function exportPage(sql: Db, part: Part, after: string | null, project: string | null = null, tag: string | null = null, since: string | null = null, until: string | null = null): Promise<Page> {
	const some = tag !== null || since !== null || until !== null;
	const rows = some && part !== "events" ? [] : part === "deleted"
		? project !== null ? [] : await sql`SELECT session_id, deleted_at FROM xm.deleted_sessions WHERE ${after}::text IS NULL OR session_id > ${after} ORDER BY session_id LIMIT ${PAGE}`
		: part === "lists"
			? await sql`SELECT id::text, project, list_name, fields, machine, account, created_at FROM xm.work_state WHERE id > ${after ?? "0"}::text::bigint
				AND (${project}::text IS NULL OR project = ${project}) ORDER BY id LIMIT ${PAGE}`
			: await sql`SELECT uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client FROM xm.events
				WHERE (${after}::text IS NULL OR uuid > ${after}) AND (${project}::text IS NULL OR project = ${project})
				AND (${tag}::text IS NULL OR (session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}) AND (tool IS DISTINCT FROM 'session_tag' OR text = ${tag})))
				AND (${since ?? until}::text IS NULL OR session_id IN (SELECT session_id FROM xm.sessions WHERE (${since}::timestamptz IS NULL OR last_ts >= ${since}::timestamptz) AND (${until}::timestamptz IS NULL OR first_ts < ${until}::timestamptz)))
				ORDER BY uuid LIMIT ${PAGE}`;
	const key = { deleted: "session_id", lists: "id", events: "uuid" }[part];
	return { rows: part === "events" ? await withTokens(sql, rows, project) : rows, next: rows.length === PAGE ? rows[PAGE - 1][key] : null };
}

/** Writes a complete file or none: it appears under its name only when it is finished. */
export async function writeExport(file: string, page: (part: Part, after: string | null) => Promise<Page>, projectFolders: string[] = [], password?: string, privateFolders: string[] = [], pinned: string[] = [], pinEnds: string[] = [], projectTags: string[] = [], tagRates: string[] = []): Promise<Counts> {
	const counts: Counts = { deleted: 0, lists: 0, events: 0 };
	async function* lines() {
		yield `${JSON.stringify({ format: "extra-memory", version: 1, created: new Date().toISOString(), project_folders: projectFolders, private_folders: privateFolders, pinned_sessions: pinned, ...(pinEnds.length > 0 ? { pin_ends: pinEnds } : {}), ...(projectTags.length > 0 ? { project_tags: projectTags } : {}), ...(tagRates.length > 0 ? { tag_rates: tagRates } : {}) })}\n`;
		for (const part of PARTS) {
			for (let after: string | null = null, more = true; more;) {
				const { rows, next }: Page = await page(part, after);
				if (rows.length > 0) yield rows.map(({ id: _, ...row }) => `${JSON.stringify({ part, ...row })}\n`).join("");
				counts[part] += rows.length;
				after = next;
				more = next !== null;
			}
		}
		yield `${JSON.stringify({ end: counts })}\n`;
	}
	const partial = `${file}.partial`;
	try {
		const text = Readable.from(lines()), zip = createGzip(), out = createWriteStream(partial, { mode: 0o600 });
		if (password === undefined) await pipeline(text, zip, out);
		else await pipeline(text, zip, (source: AsyncIterable<Uint8Array>) => encrypt(source, password), out);
		await chmod(partial, 0o600);
		await rename(partial, file);
	} catch (error) { await unlink(partial).catch(() => {}); throw error; }
	return counts;
}

async function startOf(file: string): Promise<Uint8Array> {
	const handle = await open(file);
	try { return (await handle.read(Buffer.alloc(8), 0, 8, 0)).buffer; } finally { await handle.close(); }
}

/** Lines end at \n only. node:readline also ends them at U+2028 and U+2029, which JSON text can hold as they are. */
async function* linesOf(source: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
	const decoder = new TextDecoder();
	let parts: string[] = []; // of a line that is not complete yet
	for await (const chunk of source) {
		const [head, ...rest] = decoder.decode(chunk, { stream: true }).split("\n");
		parts.push(head);
		for (const next of rest) { yield parts.join(""); parts = [next]; }
	}
	const last = parts.join("") + decoder.decode();
	if (last !== "") yield last;
}

/** What is wrong with a line between the first and the last one, or null. */
function rowProblem(part: unknown, row: Record<string, unknown>): string | null {
	if (part === "events") return eventProblem(row as unknown as IngestEvent);
	if (part === "deleted") return typeof row.session_id !== "string" || !row.session_id ? "session_id must be a text that is not empty" : isTime(row.deleted_at) ? null : "deleted_at must be a time such as 2026-12-31T09:30:00Z";
	if (part !== "lists") return `part must be ${PARTS.join(", ")}`;
	for (const field of ["project", "list_name"]) if (typeof row[field] !== "string" || !row[field]) return `${field} must be a text that is not empty`;
	if (typeof row.fields !== "object" || row.fields === null || Array.isArray(row.fields)) return "fields must be an object";
	return isTime(row.created_at) ? null : "created_at must be a time such as 2026-12-31T09:30:00Z";
}

/** Reads a memory file in batches of one part. Throws, with the line, when something in it is not as docs/reference/memory-file.md says. */
export async function* readExport(file: string, passwordFile?: string): AsyncGenerator<{ part: Part; rows: Record<string, unknown>[] } | { part: Setting; rows: string[] }> {
	const start = await startOf(file), encrypted = isEncrypted(start);
	if (encrypted && !passwordFile) throw new Error("the file is encrypted. Name the file that holds its password with --password-file");
	const password = encrypted ? await passwordFrom(passwordFile!) : "";
	const source = createReadStream(file), gunzip = encrypted || (start[0] === 0x1f && start[1] === 0x8b) ? createGunzip() : new PassThrough();
	const reading = encrypted ? pipeline(source, (data: AsyncIterable<Uint8Array>) => decrypt(data, password), gunzip) : pipeline(source, gunzip);
	reading.catch(() => {}); // reported below, after the lines that could still be read
	let n = 0, ended = false, part: Part | null = null, rows: Record<string, unknown>[] = [], size = 0;
	const read: Record<string, number> = { deleted: 0, lists: 0, events: 0 };
	for await (const line of linesOf(gunzip)) {
		n++;
		if (n > 1 && line.trim() === "") continue;
		let value: Record<string, unknown>;
		try { value = JSON.parse(line); } catch { throw new Error(n === 1 ? "not an extra-memory file" : `line ${n} is not valid JSON`); }
		if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`line ${n} is not a JSON object`);
		if (n === 1) {
			if (value.format !== "extra-memory" || value.version !== 1) throw new Error("not an extra-memory file, or one from a newer version");
			for (const part of SETTINGS) {
				const values = value[part];
				if (Array.isArray(values) && values.length > 0) yield { part, rows: values as string[] };
			}
			continue;
		}
		if (ended) throw new Error(`line ${n} comes after the line with "end"`);
		if (value.end) {
			ended = true;
			for (const [name, count] of Object.entries(value.end)) if (name in read && read[name] !== count) throw new Error(`the file is not complete: it should hold ${count} lines of ${name}, and holds ${read[name]}`);
			continue;
		}
		const { part: p, ...row } = value, problem = rowProblem(p, row);
		if (problem !== null) throw new Error(`line ${n}: ${problem}`);
		read[p as Part]++;
		if (part !== null && (p !== part || rows.length >= PAGE || size > 8_000_000)) { yield { part, rows }; rows = []; size = 0; }
		part = p as Part;
		rows.push(row);
		size += line.length;
	}
	await reading;
	if (part !== null && rows.length > 0) yield { part, rows };
	if (!ended) throw new Error('the file is not complete: the last line, with "end", is missing');
}

/** Deleted ids and list entries of an export. Repeating it changes nothing. Events go through /x/ingest. */
export async function importRows(sql: Db, part: "deleted" | "lists", rows: unknown[]): Promise<number> {
	const data = JSON.stringify(rows);
	const added = part === "deleted"
		// A session that is in this memory now was not deleted here: it stays.
		? await sql`INSERT INTO xm.deleted_sessions (session_id, deleted_at)
			SELECT session_id, deleted_at FROM jsonb_to_recordset(${data}::text::jsonb) AS r(session_id text, deleted_at timestamptz)
			WHERE NOT EXISTS (SELECT 1 FROM xm.sessions s WHERE s.session_id = r.session_id) ON CONFLICT DO NOTHING RETURNING session_id`
		: await sql`INSERT INTO xm.work_state (project, list_name, fields, machine, account, created_at)
			SELECT project, list_name, fields, machine, account, created_at
			FROM ROWS FROM (jsonb_to_recordset(${data}::text::jsonb) AS (project text, list_name text, fields jsonb, machine text, account text, created_at timestamptz))
				WITH ORDINALITY AS r(project, list_name, fields, machine, account, created_at, n)
			WHERE NOT EXISTS (SELECT 1 FROM xm.work_state w WHERE w.project = r.project AND w.list_name = r.list_name
				AND w.fields = r.fields AND date_trunc('milliseconds', w.created_at) = date_trunc('milliseconds', r.created_at))
			ORDER BY n RETURNING id`;
	return added.length;
}

export const KEEP = 7;

/** How many daily backups to keep, from XM_BACKUP_KEEP. A wrong value is an error: it must never delete backups by mistake. */
export function backupsToKeep(value: string | undefined): number {
	if (!value) return KEEP;
	if (!/^[1-9]\d{0,3}$/.test(value)) throw new Error(`XM_BACKUP_KEEP must be a whole number from 1 to 9999, not "${value}"`);
	return Number(value);
}
const NAME = /^extra-memory-\d{8}T\d{6}Z\.jsonl\.gz(\.enc)?$/;
const DAY = 86_400_000;
const backupName = (time: number) => `extra-memory-${new Date(time).toISOString().replace(/[-:]|\.\d+/g, "")}.jsonl.gz`;

/**
 * Makes a backup unless the newest one is under a day old, and keeps the newest ones. Null when none was due
 * or the memory is empty. With a password file the backup is encrypted, or fails: it is never written in the open instead.
 */
export async function dailyBackup(sql: Db, dir: string, now = Date.now(), keep = KEEP, passwordFile?: string): Promise<string | null> {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const old = (await readdir(dir)).filter((name) => NAME.test(name)).sort();
	if (old.length > 0 && old[old.length - 1] > backupName(now - DAY)) return null;
	// An empty memory is a new one, or one that lost its data: its backups must not push out the good ones.
	const [{ filled }] = await sql`SELECT EXISTS (SELECT 1 FROM xm.events) OR EXISTS (SELECT 1 FROM xm.work_state) AS filled`;
	if (!filled) return null;
	const password = passwordFile ? await passwordFrom(passwordFile) : undefined;
	const file = join(dir, `${backupName(now)}${password === undefined ? "" : ".enc"}`);
	const settings: { key: string; value: any }[] = await sql`SELECT key, value FROM xm.settings WHERE key IN ('project_folders', 'private_folders', 'pinned_sessions', 'pin_ends', 'project_tags', 'tag_rates')`;
	const setting = (key: Setting) => settings.find((s) => s.key === key)?.value;
	await writeExport(file, (part, after) => exportPage(sql, part, after), setting("project_folders"), password, setting("private_folders"), setting("pinned_sessions"), endsOf(Object.entries<string>(setting("pin_ends") ?? {}).map(([session_id, until]) => ({ session_id, until }))), setting("project_tags"), Object.entries<number>(setting("tag_rates") ?? {}).map(([tag, rate]) => `${tag} ${rate}`));
	for (const name of old.slice(0, Math.max(0, old.length + 1 - keep))) await unlink(join(dir, name));
	return file;
}
