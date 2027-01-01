/** `extra-memory changes` and `file --diff`: what a session changed in the files, as a diff, read from the input of its edit tools. */
import { basename } from "node:path";
import type { ClientConfig } from "../client/common";
import { cleanPath, EDIT_TOOLS, pathInProject } from "../server/file";
import { type Entry, transcript } from "./transcript";

export interface Change { path: string; lines: string[] }
export type Input = Record<string, unknown>;

/** The clients cut the input of a tool and end it with this. */
export const CUT = /…$/;
const CONTEXT = 3, MAX_CELLS = 4_000_000;

/** JSON that stops anywhere, read as far as it goes. */
export function readPartial(text: string): unknown {
	const close: string[] = [];
	let inString = false, end = text.length;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (inString) {
			if (c === "\\") { if (i + (text[i + 1] === "u" ? 5 : 1) >= text.length) { end = i; break; } i++; } else if (c === '"') inString = false;
		} else if (c === '"') inString = true;
		else if (c === "{" || c === "[") close.push(c === "{" ? "}" : "]");
		else if (c === "}" || c === "]") close.pop();
	}
	const start = text.slice(0, end) + (inString ? '"' : ""), rest = close.reverse().join("");
	// What stands at the end can be a key without a value, or half a word such as tru.
	// Looked for only when needed: in a file of one long line it takes seconds.
	for (const body of [() => start, () => start.replace(/,?\s*(?:"(?:[^"\\]|\\.)*"\s*:?)?\s*[\w.+-]*$/, "")]) {
		try { return JSON.parse(body() + rest); } catch { /* the next one */ }
	}
	return null;
}

const split = (text: string) => { const lines = text.replace(/\r\n/g, "\n").split("\n"); if (lines.at(-1) === "") lines.pop(); return lines; };

/** The lines of both texts: "-" only in the old one, "+" only in the new one, " " in both, of which only those near a change stay. */
export function diffLines(before: string, after: string): string[] {
	const a = split(before), b = split(after);
	let top = 0, bottom = 0;
	while (top < a.length && top < b.length && a[top] === b[top]) top++;
	while (bottom < a.length - top && bottom < b.length - top && a[a.length - 1 - bottom] === b[b.length - 1 - bottom]) bottom++;
	const x = a.slice(top, a.length - bottom), y = b.slice(top, b.length - bottom), middle: string[] = [];
	if (x.length * y.length > MAX_CELLS) middle.push(...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`));
	else {
		// The longest common subsequence: same[i][j] is its length for the lines from i and from j on.
		const same = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
		for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) same[i]![j] = x[i] === y[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
		for (let i = 0, j = 0; i < x.length || j < y.length;) {
			if (i < x.length && j < y.length && x[i] === y[j]) { middle.push(` ${x[i]}`); i++; j++; }
			else if (i < x.length && (j === y.length || same[i + 1]![j]! >= same[i]![j + 1]!)) middle.push(`-${x[i++]}`);
			else middle.push(`+${y[j++]}`);
		}
	}
	const all = [...a.slice(0, top).map((l) => ` ${l}`), ...middle, ...a.slice(a.length - bottom).map((l) => ` ${l}`)];
	const near = all.map((_, i) => all.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((l) => l[0] !== " "));
	return all.flatMap((line, i) => (near[i] ? [line] : near[i - 1] && near.indexOf(true, i) > 0 ? ["@@"] : []));
}

/** A patch of Codex CLI (`*** Update File:`) or Oh My Pi (`@@:open`), one change per file. */
function patchChanges(patch: string): Change[] {
	const changes: Change[] = [];
	let sign = "";
	for (const line of split(patch)) {
		const header = line.match(/^(?:\*\*\* (?:Add|Update|Delete) File:|@@:open) (.+)$/);
		if (header) { changes.push({ path: header[1]!.trim(), lines: line.startsWith("*** Delete") ? ["(the file was deleted)"] : [] }); sign = ""; continue; }
		const to = changes.at(-1);
		if (!to) continue;
		const moved = line.match(/^\*\*\* Move to: (.+)$/);
		if (moved) to.lines.push(`(moved to ${moved[1]!.trim()})`);
		else if (/^@@:/.test(line)) sign = /^@@:find/.test(line) ? "-" : /^@@:rep/.test(line) ? "+" : "";
		else if (!/^\*\*\* /.test(line)) to.lines.push(sign + line);
	}
	return changes;
}

export const textOf = (input: Input, ...names: string[]): string | undefined => {
	for (const name of names) {
		const value = input[name];
		if (typeof value === "string") return value;
		if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string")) return value.join("\n");
	}
};

/** What the input of an edit tool does to files. The AI tools give the same things different names. */
export function changesOf(tool: string, text: string): Change[] {
	const whole = text.trim(), input = (/^[[{"]/.test(whole) ? readPartial(whole.replace(CUT, "")) : whole) as unknown;
	if (typeof input === "string") return patchChanges(input);
	if (typeof input !== "object" || input === null) return [];
	const given = input as Input, path = textOf(given, "file_path", "filePath", "path", "notebook_path", "notebookPath", "target_file", "filename");
	const patch = textOf(given, "patch", "input", "patchText", "patch_text", "diff");
	if (path === undefined) return patch === undefined ? [] : patchChanges(patch);
	if (/^(?:view|undo_edit)$/.test(String(given.command))) return [];
	if (tool.toLowerCase() === "delete_file") return [{ path, lines: ["(the file was deleted)"] }];
	const lines = [given, ...(Array.isArray(given.edits) ? given.edits as Input[] : [])].flatMap((edit, n) => {
		if (typeof edit !== "object" || edit === null) return [];
		const before = textOf(edit, "old_string", "oldString", "old_str", "oldText", "old_text"), after = textOf(edit, "new_string", "newString", "new_str", "newText", "new_text", "content", "contents", "file_text", "code_edit", "new_source", "insert_text", "source");
		return before === undefined && after === undefined ? [] : [...(n > 1 ? ["@@"] : []), ...diffLines(before ?? "", after ?? "")];
	});
	return [{ path, lines: lines.length > 0 || patch === undefined ? lines : split(patch) }];
}

const minute = (ts: string) => ts.slice(0, 16).replace("T", " ");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export interface Made { ts: string; event: string; tool: string | null; path: string; cut: boolean; diff: string }

async function changesIn(config: ClientConfig, id: string, wanted: (path: string) => boolean, file = "*"): Promise<{ session: Record<string, any>; changes: Made[] }> {
	const { session, events } = (await transcript(config, id, "tool", undefined, file)).data as { session: Record<string, any>; events: (Entry & { uuid: string })[] };
	return { session, changes: events.flatMap((e) => madeBy(session, e)).filter((c) => wanted(c.path)) };
}

/** What one event changed: nothing, if it is no call of an edit tool. */
export const madeBy = (session: Record<string, any>, e: Entry & { uuid: string }): Made[] => (EDIT_TOOLS.includes(String(e.tool).toLowerCase()) ? changesOf(e.tool!, e.text) : [])
	.map((c) => ({ ts: e.ts, event: e.uuid, tool: e.tool, path: pathInProject(c.path, session.cwd, session.project), cut: CUT.test(e.text), diff: c.lines.join("\n") }));

/** Whether a stored path is this file, in whatever folder the project lies. */
export const isFile = (path: string) => { const file = cleanPath(path).toLowerCase(); return (p: string) => { const given = cleanPath(p).toLowerCase(); return given === file || given.endsWith(`/${file}`); }; };

const shown = (changes: Made[]) => changes.flatMap((c) => ["", `${minute(c.ts)}  ${c.path}`, ...(c.diff ? [c.diff] : []), ...(c.cut ? ["(the rest was not stored)"] : [])]);
/** Said once, at the end. */
const howMuchIsCut = (changes: Made[]) => {
	const cut = changes.filter((c) => c.cut).length;
	return cut > 0 ? ["", `The memory stores the first 20,000 characters of a change, and before 2.119.0 the first 1,500: ${cut} of these changes ${cut === 1 ? "is" : "are"} longer.`] : [];
};

export async function sessionChanges(config: ClientConfig, id: string, words: string[]) {
	const wanted = words.map((w) => w.toLowerCase());
	const { session, changes } = await changesIn(config, id, (path) => wanted.every((w) => path.toLowerCase().includes(w)));
	const data = { session_id: session.session_id as string, project: session.project as string, changes };
	if (changes.length === 0) return { data, text: `Session ${session.session_id} changed no file${words.length > 0 ? ` with "${words.join(" ")}" in its path` : " with an edit tool"}.` };
	return { data, text: [`Session ${session.session_id}, project ${session.project}: ${plural(changes.length, "change")} in ${plural(new Set(changes.map((c) => c.path)).size, "file")}`, ...shown(changes), ...howMuchIsCut(changes)].join("\n") };
}

/** How one file changed: under the line of each session that `file` lists, what that session changed in it. */
export async function fileDiff<S extends { session_id: string }>(config: ClientConfig, path: string, sessions: S[], lineOf: (s: S) => string) {
	const wanted = isFile(path), all: Made[] = [], found: (S & { diffs: Made[] })[] = [];
	for (const s of sessions) {
		const { changes } = await changesIn(config, s.session_id, wanted, basename(cleanPath(path)));
		all.push(...changes);
		found.push({ ...s, diffs: changes });
	}
	return { sessions: found, text: [...found.map((s) => [lineOf(s), ...shown(s.diffs)].join("\n")), ...(howMuchIsCut(all).slice(1))].join("\n\n") };
}
