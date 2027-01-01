/** `extra-memory import <folder>` with Markdown files: each file becomes a note, and another import puts its current text in the same note. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { api, projectOf, type ClientConfig } from "../client/common";
import { MACHINE, MAX_PROMPT, type XmEvent } from "../client/events";
import { InputError } from "./usage";

const TIMEOUT_MS = 30_000;
/** How many files that were passed over are named. */
const NAMED = 5;
const MAX_FILE = 1_000_000;
const GONE = "(The file has no such part any more.)";
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`, were = (n: number) => (n === 1 ? "was" : "were");
const isMarkdown = (name: string) => /\.(?:md|markdown)$/i.test(name);

/** The Markdown files at a path. Hidden folders, node_modules and links are passed over. */
export function markdownIn(path: string): string[] {
	if (!statSync(path).isDirectory()) return isMarkdown(path) ? [path] : [];
	return readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
		if (entry.isDirectory()) return entry.name.startsWith(".") || entry.name === "node_modules" ? [] : markdownIn(join(path, entry.name));
		return entry.isFile() && isMarkdown(entry.name) ? [join(path, entry.name)] : [];
	});
}

/** The same on every machine: from the folder of the git repository, or else from the home folder. */
export function nameOf(file: string, home = homedir()): string {
	for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) if (existsSync(join(dir, ".git"))) return join(basename(dir), relative(dir, file));
	return file.startsWith(`${home}/`) ? `~/${relative(home, file)}` : file;
}

/** Parts that fit, each from a heading on where there is one in its second half, or else from an empty line or a new one. */
export function partsOf(text: string, size: number): string[] {
	const parts: string[] = [];
	while (text.length > size) {
		const head = text.slice(0, size + 1);
		let cut = ["\n#", "\n\n", "\n"].map((mark) => head.lastIndexOf(mark)).find((at) => at > size / 2) ?? size;
		if (/[\uD800-\uDBFF]/.test(text[cut - 1]!)) cut--;
		parts.push(text.slice(0, cut).trimEnd());
		text = text.slice(cut).replace(/^\n+/, "");
	}
	return text ? [...parts, text] : parts;
}
const idOf = (name: string, part: number) => `note:file:${createHash("sha256").update(part === 1 ? name : `${name}\n${part}`).digest("hex").slice(0, 32)}`;

export async function importMarkdown(config: ClientConfig, path: string, files: string[], named: string | undefined, dryRun: boolean) {
	const folder = statSync(path).isDirectory() ? resolve(path) : dirname(resolve(path));
	// The memory names a project after the folders that hold projects, which this machine does not know.
	const project = named ?? projectOf(folder, (await api<{ folders: string[] }>(config, "/x/projects", { timeoutMs: TIMEOUT_MS })).folders);
	const skipped: { file: string; why: string }[] = [], read: { name: string; events: XmEvent[] }[] = [];
	for (const file of files.map((f) => resolve(f))) {
		const name = nameOf(file), text = readFileSync(file, "utf8").trim();
		if (!text) { skipped.push({ file: name, why: "it is empty" }); continue; }
		if (text.length > MAX_FILE) { skipped.push({ file: name, why: `it has ${text.length} characters, and at most ${MAX_FILE} are read` }); continue; }
		const ts = statSync(file).mtime.toISOString(), parts = partsOf(text, MAX_PROMPT - name.length - 20);
		read.push({ name, events: parts.map((part, i) => {
			const id = idOf(name, i + 1);
			return { uuid: `${id}:0`, session_id: id, ts, kind: "prompt", tool: null, text: `${name}${i === 0 ? "" : `, part ${i + 1}`}\n\n${part}`, project, cwd: named === undefined ? folder : null, machine: MACHINE, client: "note" };
		}) });
	}
	const notes = read.reduce((n, r) => n + r.events.length, 0);
	const data = { file: path, dry_run: dryRun, project, files: files.length, added: { events: 0 }, updated: 0, deleted: 0, skipped };
	const passed = skipped.slice(0, NAMED).map((s) => `\nPassed over ${s.file}: ${s.why}`).join("") + (skipped.length > NAMED ? `\nPassed over ${skipped.length - NAMED} more. See them with --json` : "");
	if (dryRun) return { data, text: `${read.length} of ${files.length} Markdown files would become ${count(notes, "note")} of project ${project}. Nothing was imported.${passed}` };
	/** False when the memory has no such note. */
	const change = (id: string, text: string) => api(config, "/x/note", { body: { id, text }, timeoutMs: TIMEOUT_MS }).then(() => true, (error: Error) => {
		if (error.message.includes('404: {"error":"session not found"}')) return false;
		throw error;
	});
	for (const { name, events } of read) {
		for (const event of events) {
			const stored = await api<{ inserted: number; private?: number }>(config, "/x/ingest", { body: { events: [event], cwd: folder }, timeoutMs: TIMEOUT_MS });
			if (stored.private) throw new InputError("Nothing was imported: this folder is private.\nSee the private folders with: extra-memory private");
			if (stored.inserted) data.added.events++;
			else if (await change(event.session_id, event.text)) data.updated++;
			else data.deleted++;
		}
		// A deleted note never comes back, and the file can grow again. So the notes of parts that it no longer has are emptied.
		for (let part = events.length + 1; await change(idOf(name, part), `${name}, part ${part}\n\n${GONE}`); part++);
	}
	return { data, text: `Added ${count(data.added.events, "note")} to project ${project}.${data.updated ? ` ${data.updated} ${were(data.updated)} there already, with the current text now.` : ""}${data.deleted ? ` ${data.deleted} ${were(data.deleted)} deleted from the memory before, and not added again.` : ""}${passed}\nFind them with: extra-memory search <words> --client note --project ${project}` };
}
