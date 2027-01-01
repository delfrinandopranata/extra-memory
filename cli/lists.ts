/** `extra-memory lists add|start|done|drop`: changes one item of a to-do list, like the AI does with `work_state_write`. */
import { api, MACHINE, type ClientConfig } from "../client/common";
import { existsSync } from "node:fs";
import { byDue, dayOf, dueOf } from "../client/due";
import { line } from "./recap";
import { UsageError } from "./usage";

export interface List { /** Only in the lists of every project. */ project?: string; list: string; state: Record<string, unknown>; items: Record<string, unknown>[] }
interface Lists { project: string; lists: List[] }

const STATUS: Record<string, string> = { add: "todo", start: "doing", done: "done", drop: "dropped" };
const TIMEOUT_MS = 10_000;

/** A day on this machine: today, tomorrow, 3d or 2w from now, or 2027-01-31. */
export function dueDay(given: string, now = new Date()): string {
	const ahead = given === "today" ? 0 : given === "tomorrow" ? 1 : Number(given.match(/^(\d{1,3})d$/)?.[1] ?? Number(given.match(/^(\d{1,3})w$/)?.[1]) * 7);
	if (!Number.isNaN(ahead)) return dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead));
	const [, y, m, d] = given.match(/^(\d{4})-(\d\d)-(\d\d)$/) ?? [];
	// Date turns 2027-02-30 into a day of March.
	if (y === undefined || dayOf(new Date(Number(y), Number(m) - 1, Number(d))) !== given) throw new UsageError(`--due must be like today, tomorrow, 3d, 2w or 2027-01-31, not "${given}"`);
	return given;
}

/** What the user can correct: no such list or item. */
export class ListError extends Error {}

/** The item named exactly, or else the only one that contains the words, in any case. */
export function findTask(tasks: string[], words: string): string {
	if (tasks.includes(words)) return words;
	const found = tasks.filter((t) => t.toLowerCase().includes(words.toLowerCase()));
	if (found.length === 1) return found[0];
	throw new ListError(found.length === 0 ? `No item contains "${words}".\nSee the items with: extra-memory lists --all`
		: `${found.length} items contain "${words}". Give more of the text:\n${found.map((t) => `  ${t}`).join("\n")}`);
}

export async function changeList(config: ClientConfig, where: { project: string; cwd?: string }, [action, list, ...words]: string[], due?: string) {
	if (!Object.hasOwn(STATUS, action)) throw new UsageError(`lists knows ${Object.keys(STATUS).join(", ")}, edit, move, rename and import, not "${action}"`);
	const text = words.join(" ").trim(), name = list?.trim();
	if (!name || !text) throw new UsageError(`usage: extra-memory lists ${action} <list> <task>`);
	if (where.project.trim() === "*") throw new UsageError("--project must name one project to change a list");
	if (due !== undefined && action !== "add" && action !== "start") throw new UsageError("--due goes with add or start");
	const day = due === undefined ? undefined : due === "none" ? null : dueDay(due);
	let task = text;
	if (action !== "add") {
		const query = new URLSearchParams({ ...where, list: name, include_closed: "true" });
		const { project, lists } = await api<Lists>(config, `/x/work-state?${query}`, { timeoutMs: TIMEOUT_MS });
		if (lists.length === 0) throw new ListError(`Project ${project} has no list "${name}".\nFind names with: extra-memory lists --all`);
		task = findTask(lists[0].items.map((i) => String(i.task)), text);
	}
	const data = await api<Lists>(config, "/x/work-state", { timeoutMs: TIMEOUT_MS, body: { ...where, list: name, machine: MACHINE, fields: { task, status: STATUS[action], ...(day === undefined ? {} : { due: day }) } } });
	return { data, change: `${{ add: "Added", start: "Started", done: "Done", drop: "Dropped" }[action]}: ${task}${day ? ` (due ${day})` : ""}` };
}

/** Gives an item another text. What else is known of it stays. */
export async function editItem(config: ClientConfig, where: { project: string; cwd?: string }, [list, ...words]: string[], to: string | undefined) {
	const name = list?.trim(), text = words.join(" ").trim();
	if (!name || !text || !to?.trim()) throw new UsageError("usage: extra-memory lists edit <list> <task> --to <new text>");
	if (where.project.trim() === "*") throw new UsageError("--project must name one project to change a list");
	const { project, lists } = await api<Lists>(config, `/x/work-state?${new URLSearchParams({ ...where, list: name, include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS });
	if (lists.length === 0) throw new ListError(`Project ${project} has no list "${name}".\nFind names with: extra-memory lists --all`);
	const task = findTask(lists[0]!.items.map((i) => String(i.task)), text);
	const data = await api<Lists & { task: string; to: string }>(config, "/x/work-state/rename", { timeoutMs: TIMEOUT_MS, body: { ...where, list: name, task, to: to.trim() } });
	return { data, change: `Changed: ${task}\n     to: ${data.to}` };
}

/** Puts an item into another list of the project, or without an item gives the whole list another name. */
export async function moveItem(config: ClientConfig, where: { project: string; cwd?: string }, [action, list, ...words]: string[], to: string | undefined) {
	const name = list?.trim(), text = words.join(" ").trim(), whole = action === "rename";
	if (!name || (whole ? text !== "" : !text) || !to?.trim()) throw new UsageError(whole ? "usage: extra-memory lists rename <list> --to <new name>" : "usage: extra-memory lists move <list> <task> --to <other list>");
	if (where.project.trim() === "*") throw new UsageError("--project must name one project to change a list");
	const { project, lists } = await api<Lists>(config, `/x/work-state?${new URLSearchParams({ ...where, list: name, include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS });
	if (lists.length === 0) throw new ListError(`Project ${project} has no list "${name}".\nFind names with: extra-memory lists --all`);
	const task = whole ? undefined : findTask(lists[0]!.items.map((i) => String(i.task)), text);
	const data = await api<Lists & { to: string }>(config, "/x/work-state/move", { timeoutMs: TIMEOUT_MS, body: { ...where, list: name, task, to: to.trim() } });
	return { data, change: whole ? `Renamed: ${name} to ${data.to}` : `Moved to ${data.to}: ${task}` };
}

/** How a check box shows each status. Obsidian and others know the last two as well. */
const BOX: Record<string, string> = { todo: " ", done: "x", doing: "/", dropped: "-" };
const STATUS_OF: Record<string, string> = { " ": "todo", x: "done", X: "done", "/": "doing", "-": "dropped" };

/** The lists as check boxes, which `lists import` reads again. */
export function checkboxes(lists: List[]): string {
	return lists.map((l) => [`## ${line(`${l.project === undefined ? "" : `${l.project}: `}${l.list}`, 200)}`, "",
		...byDue(l.items).map((i) => `- [${BOX[String(i.status ?? "todo").toLowerCase()] ?? " "}] ${String(i.task).replace(/\s+/g, " ").trim()}${dueOf(i) ? ` (due ${dueOf(i)})` : ""}`)].join("\n")).join("\n\n");
}

/** The items with a check box in a Markdown text. Of two with the same text the last one counts. */
export function itemsOf(markdown: string): { task: string; status: string; due: string | null }[] {
	const items = new Map<string, { task: string; status: string; due: string | null }>();
	for (const [, box, text] of markdown.matchAll(/^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[([ xX/-])\][ \t]+(.+?)[ \t\r]*$/gm)) {
		const [, task, due] = text!.match(/^(.*?)(?:\s*\((?:due|overdue since) (\d{4}-\d\d-\d\d)\))?$/)!;
		if (task) items.set(task, { task, status: STATUS_OF[box!]!, due: due ?? null });
	}
	return [...items.values()];
}

/** Brings a list up to date with the check boxes of a file. What the file does not name stays as it is. */
export async function importList(config: ClientConfig, where: { project: string; cwd?: string }, list: string | undefined, file: string | undefined, dryRun: boolean, input: () => Promise<string> = () => Bun.stdin.text()) {
	const name = list?.trim();
	if (!name || !file) throw new UsageError("usage: extra-memory lists import <list> <file>");
	if (where.project.trim() === "*") throw new UsageError("--project must name one project to change a list");
	if (file !== "-" && !existsSync(file)) throw new ListError(`There is no file ${file}`);
	const items = itemsOf(file === "-" ? await input() : await Bun.file(file).text());
	if (items.length === 0) throw new ListError(`${file === "-" ? "The text" : file} has no item with a check box, such as: - [ ] Test on a Mac`);
	const { project, lists } = await api<Lists>(config, `/x/work-state?${new URLSearchParams({ ...where, list: name, include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS });
	const stored = new Map((lists[0]?.items ?? []).map((i) => [String(i.task).replace(/\s+/g, " ").trim(), i]));
	const counts = { added: 0, changed: 0, same: 0, closed: 0 };
	for (const item of items) {
		const old = stored.get(item.task), same = old && String(old.status ?? "todo").toLowerCase() === item.status && dueOf(old) === item.due;
		// What was finished before the memory knew it is nothing to do.
		if (!old && ["done", "dropped"].includes(item.status)) { counts.closed++; continue; }
		if (same) { counts.same++; continue; }
		counts[old ? "changed" : "added"]++;
		if (!dryRun) await api(config, "/x/work-state", { timeoutMs: TIMEOUT_MS, body: { ...where, list: name, machine: MACHINE, fields: { task: old ? old.task : item.task, status: item.status, ...(item.due !== null || old?.due ? { due: item.due } : {}) } } });
	}
	return { data: { project, list: name, dry_run: dryRun, ...counts }, text: `${dryRun ? "Would add" : "Added"} ${counts.added} and ${dryRun ? "change" : "changed"} ${counts.changed} in list "${name}" of project ${project}.${counts.same ? ` Already the same: ${counts.same}.` : ""}${counts.closed ? ` Finished, and not in the list: ${counts.closed}, passed over.` : ""}` };
}
