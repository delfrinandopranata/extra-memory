/** The day by which an item of a to-do list is due: its field `due`, as 2027-01-31. */
type Item = Record<string, unknown>;

/** The day on this machine. */
export const dayOf = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** An AI can write anything in the field, so only a day counts. */
export const dueOf = (item: Item): string | null => (typeof item.due === "string" && /^\d{4}-\d\d-\d\d(?:T|$)/.test(item.due) ? item.due.slice(0, 10) : null);

/** ` (due 2027-01-31)`, or nothing for an item without a day or one that is closed. */
export function dueNote(item: Item, today = dayOf()): string {
	const due = dueOf(item);
	if (due === null || ["done", "dropped"].includes(String(item.status ?? "").toLowerCase())) return "";
	return due < today ? ` (overdue since ${due})` : due === today ? " (due today)" : ` (due ${due})`;
}

/** What is due first comes first, and items without a day keep their order after them. */
export const byDue = (items: Item[]) => [...items].sort((a, b) => (dueOf(a) ?? "9999").localeCompare(dueOf(b) ?? "9999"));
