/** `extra-memory hours`: how long was worked on each day and project, from the times of the stored events. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError } from "./usage";

interface Hours { tag?: string; since: string; pause_minutes: number; seconds: number; days: { day: string; seconds: number }[]; projects: { project: string; seconds: number }[];
	entries: { day: string; project: string; seconds: number; sessions: number; prompts: number }[] }

/** Rounded to the minute, as 2h 05m. */
export const length = (seconds: number) => { const minutes = Math.round(seconds / 60); return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`; };
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export const PERIODS = ["week", "month"] as const;
export type Per = (typeof PERIODS)[number];

/** The Monday of the week, or the month, of a day. */
export function periodOf(day: string, per: Per): string {
	if (per === "month") return day.slice(0, 7);
	const monday = new Date(`${day}T00:00:00Z`);
	monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
	return monday.toISOString().slice(0, 10);
}

/** The days added up. A session can go on for several days, so sessions are not added. */
function inPeriods(data: Hours, per: Per) {
	const periods = new Map<string, { start: string; days: number; seconds: number; projects: Map<string, { project: string; seconds: number; prompts: number }> }>();
	const of = (day: string) => { const start = periodOf(day, per), found = periods.get(start) ?? { start, days: 0, seconds: 0, projects: new Map() }; periods.set(start, found); return found; };
	for (const d of data.days) { const p = of(d.day); p.days++; p.seconds += d.seconds; }
	for (const e of data.entries) {
		const { projects } = of(e.day), sum = projects.get(e.project) ?? { project: e.project, seconds: 0, prompts: 0 };
		projects.set(e.project, { ...sum, seconds: sum.seconds + e.seconds, prompts: sum.prompts + e.prompts });
	}
	return [...periods.values()].sort((a, b) => b.start.localeCompare(a.start)).map((p) => ({ ...p, projects: [...p.projects.values()].sort((a, b) => b.seconds - a.seconds) }));
}

export async function hours(config: ClientConfig, filter: Record<string, string | undefined>, csv: boolean, per?: Per) {
	const query = new URLSearchParams(Object.entries({ ...filter, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<Hours>(config, `/x/hours?${query}`, { timeoutMs: 60_000 });
	if (filter.tag?.trim() && !data.tag) throw new OldMemoryError();
	const total = `${length(data.seconds)} on ${count(data.days.length, "day")}. Pauses of more than ${data.pause_minutes} minutes are not counted.`;
	const sums = data.projects.length > 1 ? ["", "Projects", ...data.projects.map((p) => `  ${length(p.seconds)}  ${p.project}`)] : [];
	if (per !== undefined && (csv || data.entries.length > 0)) {
		const periods = inPeriods(data, per), { days: _, entries: __, ...rest } = data;
		return { data: { ...rest, per, periods }, text: (csv ? [`${per},project,hours,prompts`, ...periods.flatMap((p) => p.projects.map((e) => [p.start, cell(e.project), (e.seconds / 3600).toFixed(2), e.prompts].join(",")))]
			: [total, ...periods.flatMap((p) => ["", `${per === "week" ? "Week from " : ""}${p.start}  ${length(p.seconds)} on ${count(p.days, "day")}`, ...p.projects.map((e) => `  ${length(e.seconds)}  ${e.project}  ${count(e.prompts, "prompt")}`)]), ...sums]).join("\n") };
	}
	if (csv) return { data, text: ["day,project,hours,sessions,prompts", ...data.entries.map((e) => [e.day, cell(e.project), (e.seconds / 3600).toFixed(2), e.sessions, e.prompts].join(","))].join("\n") };
	if (data.entries.length === 0) return { data, text: "No work is stored in that time." };
	const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" }), of = Map.groupBy(data.entries, (e) => e.day);
	return { data, text: [total,
		...data.days.flatMap((d) => ["", `${weekday.format(new Date(`${d.day}T00:00:00Z`))} ${d.day}  ${length(d.seconds)}`, ...(of.get(d.day) ?? []).map((e) => `  ${length(e.seconds)}  ${e.project}  ${count(e.sessions, "session")}, ${count(e.prompts, "prompt")}`)]),
		...sums].join("\n") };
}
