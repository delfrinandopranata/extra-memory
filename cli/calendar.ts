/** `extra-memory lists --calendar`: the open items with a due day as all-day events of an iCalendar file (RFC 5545), for any calendar app. */
import { dayOf, dueOf } from "../client/due";
import { stepOf } from "../server/repeat";
import type { List } from "./lists";
import { line } from "./recap";

const MAX_OCTETS = 75;
const escaped = (text: string) => text.replace(/[\\;,]/g, "\\$&");
const compact = (day: string) => day.replaceAll("-", "");

/** A line has at most 75 bytes. The rest goes on in lines that begin with a space. No character is cut in two. */
function folded(text: string): string {
	const lines: string[] = [];
	let now = "", size = 0;
	for (const c of text) {
		const bytes = Buffer.byteLength(c);
		if (size + bytes > MAX_OCTETS) { lines.push(now); now = " "; size = 1; }
		now += c; size += bytes;
	}
	return [...lines, now].join("\r\n");
}

/** An AI can write a day that does not exist, such as 2027-02-30. */
const exists = (day: string) => { const [y, m, d] = day.split("-").map(Number); return dayOf(new Date(y!, m! - 1, d)) === day; };

/** The file, or null when no open item has a day. An item keeps its UID, so that a second import changes its event instead of adding one. */
export function calendar(lists: List[], project: string | null, now = new Date()): { text: string; events: number } | null {
	const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
	const events = lists.flatMap((l) => l.items.filter((i) => !["done", "dropped"].includes(String(i.status ?? "").toLowerCase())).flatMap((i) => {
		const due = dueOf(i), where = l.project ?? project ?? "", task = String(i.task);
		if (due === null || !exists(due)) return [];
		const step = stepOf(i.every);
		// A calendar passes over the months without that day, so such an item has only its next one.
		const rule = step === null || (["month", "year"].includes(step.unit) && Number(due.slice(8)) > 28) ? [] : [`RRULE:FREQ=${{ day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" }[step.unit]};INTERVAL=${step.n}`];
		const id = new Bun.CryptoHasher("sha256").update(JSON.stringify([where, l.list, task])).digest("hex").slice(0, 32);
		return [["BEGIN:VEVENT", `UID:${id}@extra-memory`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact(due)}`, ...rule, `SUMMARY:${escaped(line(task, 200))}`,
			`DESCRIPTION:${escaped(line(`Project ${where}, list ${l.list}`, 400))}`, "TRANSP:TRANSPARENT", "END:VEVENT"]];
	}));
	if (events.length === 0) return null;
	return { events: events.length, text: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//extra-memory//lists//EN", ...events.flat(), "END:VCALENDAR"].map(folded).join("\r\n") };
}
