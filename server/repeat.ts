/** To-do items that come back: the field `every`, such as 1w, gives an item its next day when it is done. Days are texts such as 2027-01-31. */
export interface Step { n: number; unit: "day" | "week" | "month" | "year" }
type Item = Record<string, unknown>;

const WORDS: Record<string, Step["unit"]> = { d: "day", day: "day", days: "day", daily: "day", w: "week", week: "week", weeks: "week", weekly: "week", m: "month", month: "month", months: "month", monthly: "month", y: "year", year: "year", years: "year", yearly: "year" };

/** 1w, 2 weeks, month or daily. An AI can write anything in the field, so what is none of these is no step. */
export function stepOf(every: unknown): Step | null {
	const [, n, word] = (typeof every === "string" ? every.trim().toLowerCase() : "").match(/^(?:([1-9]\d?) ?)?([a-z]+)$/) ?? [];
	const unit = word !== undefined && Object.hasOwn(WORDS, word) ? WORDS[word] : undefined;
	return unit === undefined || (n !== undefined && word!.endsWith("ly")) ? null : { n: Number(n ?? 1), unit };
}

/** every week, or every 2 weeks. */
export const stepText = ({ n, unit }: Step) => `every ${n === 1 ? unit : `${n} ${unit}s`}`;

/** The day, or null for what is none, such as 2027-02-30. */
export function dayIn(value: unknown): string | null {
	const day = typeof value === "string" ? value.match(/^(\d{4}-\d\d-\d\d)(?:T|$)/)?.[1] : undefined, at = day === undefined ? Number.NaN : Date.parse(`${day}T00:00:00Z`);
	return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day ? day! : null;
}

/** So many steps after a day. A month without that day takes its last one. */
function after(day: string, { n, unit }: Step, times: number): string {
	const at = new Date(`${day}T00:00:00Z`), steps = n * times;
	if (unit === "day" || unit === "week") at.setUTCDate(at.getUTCDate() + steps * (unit === "week" ? 7 : 1));
	else {
		const wanted = at.getUTCDate();
		at.setUTCDate(1);
		at.setUTCMonth(at.getUTCMonth() + steps * (unit === "year" ? 12 : 1));
		at.setUTCDate(Math.min(wanted, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate()));
	}
	return at.toISOString().slice(0, 10);
}

/** The first step that is later than a day. It goes from the day it began with, so that the 31st stays the 31st after a short month. */
function firstAfter(from: string, step: Step, day: string): string {
	const days = (Date.parse(day) - Date.parse(from)) / 86_400_000, length = step.n * { day: 1, week: 7, month: 31, year: 366 }[step.unit];
	let times = Math.max(1, Math.floor(days / length));
	while (after(from, step, times) <= day) times++;
	return after(from, step, times);
}

/** The next day of an item that was just done, and the fields that open it again, or null when it does not come back. Done a second time on one day, for example by a repeated call, it stays as it is. */
export function comesBack(item: Item, today: string): { due: string; fields?: { status: "todo"; due: string; every_from: string; last_done: string } } | null {
	const step = stepOf(item.every);
	if (step === null) return null;
	const due = dayIn(item.due), from = dayIn(item.every_from);
	if (due !== null && due > today && item.last_done === today) return { due };
	// A day that was set by hand since then begins a new row.
	const began = due === null ? today : from !== null && from <= due && (from === due || firstAfter(from, step, dayBefore(due)) === due) ? from : due;
	const next = firstAfter(began, step, due !== null && due > today ? due : today);
	return { due: next, fields: { status: "todo", due: next, every_from: began, last_done: today } };
}
const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
