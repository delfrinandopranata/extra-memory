import { stepOf, stepText } from "../server/repeat";

/** The day by which an item of a to-do list is due: its field `due`, as 2027-01-31. */
type Item = Record<string, unknown>;

/** The day on this machine. */
export const dayOf = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** An AI can write anything in the field, so only a day counts. */
export const dueOf = (item: Item): string | null => (typeof item.due === "string" && /^\d{4}-\d\d-\d\d(?:T|$)/.test(item.due) ? item.due.slice(0, 10) : null);

/** ` (due 2027-01-31)`, or nothing for an item without a day or one that is closed. */
export function dueNote(item: Item, today = dayOf()): string {
	const due = dueOf(item);
	const step = stepOf(item.every), often = step === null ? "" : `${due === null ? "" : ", "}${stepText(step)}`;
	if ((due === null && often === "") || ["done", "dropped"].includes(String(item.status ?? "").toLowerCase())) return "";
	return due === null ? ` (${often})` : due < today ? ` (overdue since ${due}${often})` : due === today ? ` (due today${often})` : ` (due ${due}${often})`;
}

/** When an item was finished. One that comes back can be open again, and finished more than once. */
export function finishedAt(item: Item): Date[] {
	if (Array.isArray(item.done_at)) return item.done_at.map((at) => new Date(String(at)));
	return String(item.status ?? "").toLowerCase() === "done" && item.updated ? [new Date(String(item.updated))] : [];
}

/** What is due first comes first, and items without a day keep their order after them. */
export const byDue = (items: Item[]) => [...items].sort((a, b) => (dueOf(a) ?? "9999").localeCompare(dueOf(b) ?? "9999"));
