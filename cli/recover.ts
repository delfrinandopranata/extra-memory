/** `extra-memory recover`: the text of a file as the AI tools left it, put together from their stored changes. */
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { cleanPath, EDIT_TOOLS } from "../server/file";
import { CUT, type Input, isFile, readPartial, textOf } from "./changes";
import { pathInRepository } from "./history";
import { type Entry, transcript } from "./transcript";
import { InputError } from "./usage";

type Edit = { from: string; to: string; all: boolean };
/** What a call does to one file. "unknown" is a change whose stored form does not say what the file became. */
export type Step = { path: string } & ({ kind: "write"; text: string } | { kind: "edit"; edits: Edit[] } | { kind: "delete" } | { kind: "unknown" });

/** A patch of Codex CLI. The lines around a change are in it, so each part is a piece of the old text and one of the new. */
function patchSteps(patch: string): Step[] {
	const steps: Step[] = [];
	for (const part of patch.replace(/\r\n/g, "\n").split(/^(?=\*\*\* (?:Add|Update|Delete) File: |@@:open )/m)) {
		const [, what, path = ""] = part.match(/^(?:\*\*\* (Add|Update|Delete) File:|@@:open) (.+)/) ?? [];
		if (!path) continue;
		const body = part.split("\n").slice(1), moved = body.some((l) => l.startsWith("*** Move to: "));
		const lines = body.filter((l) => !l.startsWith("*** "));
		if (what === "Add") steps.push({ path: path.trim(), kind: "write", text: lines.filter((l) => l[0] === "+").map((l) => `${l.slice(1)}\n`).join("") });
		else if (what === "Delete" || moved) steps.push({ path: path.trim(), kind: "delete" });
		else if (what === undefined) steps.push({ path: path.trim(), kind: "unknown" });
		else {
			const hunks: string[][] = [[]];
			for (const line of lines) { if (line.startsWith("@@")) hunks.push([]); else hunks.at(-1)!.push(line); }
			// An empty line stands for an empty line of the file, but the last one is only the end of the patch.
			const edits = hunks.map((h) => (h.at(-1) === "" ? h.slice(0, -1) : h)).filter((h) => h.length > 0).map((h) => {
				const side = (sign: string) => h.filter((l) => l[0] !== sign).map((l) => l.slice(1)).join("\n");
				return { from: side("+"), to: side("-"), all: false };
			});
			steps.push(edits.some((e) => e.from === "") ? { path: path.trim(), kind: "unknown" } : { path: path.trim(), kind: "edit", edits });
		}
	}
	return steps;
}

/** What the stored input of an edit tool does to files. */
export function stepsOf(tool: string, stored: string): Step[] {
	const cut = CUT.test(stored), whole = stored.trim();
	const input = (/^[[{"]/.test(whole) ? readPartial(whole.replace(CUT, "")) : whole.replace(CUT, "")) as unknown;
	const patched = (patch: string) => { const steps = patchSteps(patch), last = steps.at(-1); return cut && last?.kind === "edit" ? [...steps.slice(0, -1), { path: last.path, kind: "unknown" } as Step] : steps; };
	if (typeof input === "string") return patched(input);
	if (typeof input !== "object" || input === null) return [];
	const given = input as Input, path = textOf(given, "file_path", "filePath", "path", "target_file", "filename"), command = String(given.command);
	if (path === undefined) return patched(textOf(given, "patch", "input", "patchText", "patch_text", "diff") ?? "");
	if (command === "view") return [];
	if (tool.toLowerCase() === "delete_file") return [{ path, kind: "delete" }];
	const olds = (e: Input) => textOf(e, "old_string", "oldString", "old_str", "oldText", "old_text"), news = (e: Input) => textOf(e, "new_string", "newString", "new_str", "newText", "new_text");
	const parts = [given, ...(Array.isArray(given.edits) ? given.edits as Input[] : [])].filter((e) => typeof e === "object" && e !== null && olds(e) !== undefined);
	if (parts.length > 0) {
		// Of a change that was cut, the new text may be the part that is missing.
		if (cut) return [{ path, kind: "unknown" }];
		const edits = parts.map((e) => ({ from: olds(e)!, to: news(e) ?? "", all: [e.replace_all, e.replaceAll, e.allow_multiple, given.replace_all].includes(true) }));
		// Without an old text, the new one is the whole file.
		return edits[0]!.from === "" ? [{ path, kind: "write", text: edits[0]!.to }] : [{ path, kind: "edit", edits }];
	}
	const text = /^(?:append|insert|insert_at_line)$/i.test(command) || /^(?:append|insert_at_line|file_edit_insert)$/i.test(tool) || given.append === true ? undefined : textOf(given, "content", "contents", "file_text");
	return [text === undefined ? { path, kind: "unknown" } : { path, kind: "write", text }];
}

/** The text after these edits, or null if one of them has no place in it, or more than one. */
export function applied(text: string, edits: Edit[]): string | null {
	for (const { from, to, all } of edits) {
		const at = from === "" ? -1 : text.indexOf(from);
		if (at < 0 || (!all && text.indexOf(from, at + 1) >= 0)) return null;
		text = all ? text.replaceAll(from, () => to) : text.slice(0, at) + to + text.slice(at + from.length);
	}
	return text;
}

interface Found { session_id: string; project: string; machine: string; client: string | null; last_ts: string }
type Made = Step & { ts: string; cut: boolean; session: Found };
const MAX_SESSIONS = 100, AT_ONCE = 4;
const lastWrite = (made: Made[]) => made.findLastIndex((m) => m.kind === "write");
const minute = (ts: string) => ts.slice(0, 16).replace("T", " ");

interface Changed { path: string; changes: number; last_ts: string; session_id: string }
/** The files of this project that an AI changed and that are not in its folder here. */
export async function lostFiles(config: ClientConfig, filter: Record<string, string | undefined>, cwd = process.cwd()) {
	let root = cwd;
	for (let dir = cwd; ; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) { root = dir; break; }
		if (dir === dirname(dir)) break;
	}
	const query = new URLSearchParams(Object.entries({ limit: "100", ...filter }).filter((e): e is [string, string] => e[1] !== undefined));
	const { files, total } = await api<{ files: Changed[]; total: number }>(config, `/x/files?${query}`, { timeoutMs: 60_000 });
	// A full path is outside the project, often on another machine.
	const lost = files.filter((f) => !/^(?:\/|[A-Za-z]:\/|~)/.test(f.path) && !existsSync(join(root, f.path)));
	const data = { folder: root, looked_at: files.length, files: lost.map(({ path, changes, last_ts, session_id }) => ({ path, changes, last_ts, session_id })) };
	const rest = total > files.length ? [`The latest ${files.length} of ${total} changed files were looked at. Use --until to look at older ones.`] : [];
	if (lost.length === 0) return { data, text: [files.length === 0 ? "No stored session changed a file of this project." : `Every file that an AI changed is in ${root}.`, ...rest].join("\n") };
	return { data, text: [`Changed by an AI, and not in ${root} now: deleted, renamed or on another branch.`, "", ...lost.map((f) => `${minute(f.last_ts)}  ${relative(cwd, join(root, f.path))}`), "", "Print one with: extra-memory recover <path>", ...rest].join("\n") };
}

/** `path` is the one from the root of the project. By default it is worked out from the folder here. */
export async function recover(config: ClientConfig, given: string, filter: Record<string, string | undefined>, path = pathInRepository(given.trim())) {
	const wanted = isFile(path);
	const query = new URLSearchParams(Object.entries({ path, changed: "true", limit: String(MAX_SESSIONS), ...filter }).filter((e): e is [string, string] => e[1] !== undefined));
	const { sessions } = await api<{ sessions: Found[] }>(config, `/x/file?${query}`, { timeoutMs: 60_000 });
	if (sessions.length === 0) throw new InputError(`No stored session changed ${path}. Look in every project with --project '*'.`);
	// The same file in two folders, or on two machines, is two texts.
	const copies = new Map<string, Made[]>(), before = filter.until ? Date.parse(filter.until) : Infinity;
	const newestFirst = () => [...copies.entries()].sort(([, a], [, b]) => Date.parse(b.at(-1)!.ts) - Date.parse(a.at(-1)!.ts));
	const waiting = [...sessions].sort((a, b) => Date.parse(b.last_ts) - Date.parse(a.last_ts));
	while (waiting.length > 0) {
		// What was changed before the last full text does not count any more.
		const made = newestFirst()[0]?.[1], base = made?.[lastWrite(made)];
		if (base && Date.parse(waiting[0]!.last_ts) < Date.parse(base.ts)) break;
		await Promise.all(waiting.splice(0, AT_ONCE).map(async (session) => {
			const { session: { cwd }, events } = (await transcript(config, session.session_id, "tool", undefined, basename(path))).data as { session: { cwd?: string | null }; events: Entry[] };
			for (const e of events) {
				if (!EDIT_TOOLS.includes(String(e.tool).toLowerCase()) || Date.parse(e.ts) >= before) continue;
				for (const step of stepsOf(e.tool!, e.text).filter((s) => wanted(s.path))) {
					const file = cleanPath(step.path), full = /^(?:\/|[A-Za-z]:\/|~)/.test(file) || !cwd ? file : `${cleanPath(cwd)}/${file}`, key = `${session.machine}:${full}`;
					copies.set(key, [...(copies.get(key) ?? []), { ...step, ts: e.ts, cut: CUT.test(e.text), session }]);
				}
			}
		}));
		for (const made of copies.values()) made.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
	}
	const all = newestFirst(), found = all.find(([, made]) => lastWrite(made) >= 0);
	if (!found) throw new InputError(`No AI tool wrote ${path} in full in a stored session, so its text cannot be put together.\nSee what was changed in it: extra-memory file ${path} --diff`);
	const [place, made] = found, from = lastWrite(made), base = made[from] as Made & { kind: "write" };
	let text = base.text, last = base as Made, deleted: string | null = null, fitted = 0, missing = 0;
	for (const m of made.slice(from + 1)) {
		if (m.kind === "delete") { deleted = m.ts; continue; }
		const next = m.kind === "edit" ? applied(text, m.edits) : null;
		if (next === null) missing++; else { text = next; last = m; fitted++; }
	}
	const data = { path, copy: place, written: base.ts, changed: last.ts, deleted, session_id: last.session.session_id, project: last.session.project, machine: last.session.machine, client: last.session.client,
		complete: !base.cut && missing === 0, cut: base.cut, changes: fitted, missing, text };
	const many = (n: number) => `${n} later change${n === 1 ? "" : "s"}`;
	const notes = [`${place}, as of ${minute(last.ts)}: written ${minute(base.ts)}, with ${many(fitted)}. Session ${last.session.session_id}`,
		...(deleted ? [`It was deleted ${minute(deleted)}.`] : []),
		...(base.cut ? ["Not complete: only the first part of this long file was stored."] : []),
		...(missing > 0 ? [`${many(missing)} did not fit and ${missing === 1 ? "is" : "are"} not in it: the call may have failed, or the file was also changed by hand or by a command. See extra-memory file ${path} --diff`] : []),
		...(all[0] !== found ? [`A newer change is in ${all[0]![0]}, which no AI tool wrote in full.`] : [])];
	return { data, text: text.replace(/\r?\n$/, ""), notes };
}

/** Writes one file, or every one that is gone here, into a folder that is new or empty. So nothing is ever overwritten. */
export async function recoverInto(config: ClientConfig, given: string | undefined, into: string, filter: Record<string, string | undefined>, cwd = process.cwd()) {
	const folder = resolve(cwd, into);
	const there = await readdir(folder).catch((error) => { if (error.code === "ENOENT") return []; throw new InputError(`Cannot use ${folder} as a folder: ${error.message}`); });
	if (there.length > 0) throw new InputError(`${folder} is not empty. Give a new folder, so that nothing is overwritten.`);
	const lost = given === undefined ? await lostFiles(config, filter, cwd) : null;
	if (lost && lost.data.files.length === 0) return { data: { folder, files: [], failed: [] }, text: lost.text };
	const files: { path: string; complete: boolean; notes: string[] }[] = [], failed: { path: string; reason: string }[] = [];
	for (const path of lost ? lost.data.files.map((f) => f.path) : [pathInRepository(given!.trim(), cwd)]) {
		try {
			const { data, notes } = await recover(config, path, filter, path);
			// The path is stored text: it must not lead out of the folder. A full one keeps its parts below it.
			const to = resolve(folder, `./${path.replace(/^[A-Za-z]:/, "")}`);
			if (!to.startsWith(folder + sep)) throw new InputError("Its path leads out of the folder.");
			await mkdir(dirname(to), { recursive: true });
			await writeFile(to, data.text, { flag: "wx" });
			files.push({ path: to, complete: data.complete, notes });
		} catch (error) {
			if (!(error instanceof InputError) && !["EEXIST", "ENOTDIR", "ENAMETOOLONG", "EISDIR"].includes((error as { code?: string }).code ?? "")) throw error;
			failed.push({ path, reason: (error as Error).message.split("\n")[0]! });
		}
	}
	const part = files.filter((f) => !f.complete).length;
	return { data: { folder, files, failed }, text: [`Wrote ${files.length} file${files.length === 1 ? "" : "s"} into ${folder}${part > 0 ? `, ${part} of them not complete` : ""}.`,
		...files.flatMap((f) => [`  ${relative(folder, f.path)}${f.complete ? "" : "  (not complete)"}`]),
		...(failed.length > 0 ? ["", "Not written:", ...failed.map((f) => `  ${f.path}: ${f.reason}`)] : []),
		...(part > 0 ? ["", "See what is missing in one with: extra-memory recover <path>"] : [])].join("\n") };
}
