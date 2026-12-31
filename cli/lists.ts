/** `extra-memory lists add|start|done|drop`: changes one item of a to-do list, like the AI does with `work_state_write`. */
import { api, MACHINE, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

export interface List { /** Only in the lists of every project. */ project?: string; list: string; state: Record<string, unknown>; items: Record<string, unknown>[] }
interface Lists { project: string; lists: List[] }

const STATUS: Record<string, string> = { add: "todo", start: "doing", done: "done", drop: "dropped" };
const TIMEOUT_MS = 10_000;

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

export async function changeList(config: ClientConfig, where: { project: string; cwd?: string }, [action, list, ...words]: string[]) {
	if (!Object.hasOwn(STATUS, action)) throw new UsageError(`lists knows ${Object.keys(STATUS).join(", ")}, not "${action}"`);
	const text = words.join(" ").trim(), name = list?.trim();
	if (!name || !text) throw new UsageError(`usage: extra-memory lists ${action} <list> <task>`);
	if (where.project.trim() === "*") throw new UsageError("--project must name one project to change a list");
	let task = text;
	if (action !== "add") {
		const query = new URLSearchParams({ ...where, list: name, include_closed: "true" });
		const { project, lists } = await api<Lists>(config, `/x/work-state?${query}`, { timeoutMs: TIMEOUT_MS });
		if (lists.length === 0) throw new ListError(`Project ${project} has no list "${name}".\nFind names with: extra-memory lists --all`);
		task = findTask(lists[0].items.map((i) => String(i.task)), text);
	}
	const data = await api<Lists>(config, "/x/work-state", { timeoutMs: TIMEOUT_MS, body: { ...where, list: name, machine: MACHINE, fields: { task, status: STATUS[action] } } });
	return { data, change: `${{ add: "Added", start: "Started", done: "Done", drop: "Dropped" }[action]}: ${task}` };
}
