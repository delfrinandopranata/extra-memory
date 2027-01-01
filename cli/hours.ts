/** `extra-memory hours`: how long was worked on each day and project, from the times of the stored events. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError } from "./usage";

interface Hours { tag?: string; since: string; pause_minutes: number; seconds: number; days: { day: string; seconds: number }[]; projects: { project: string; seconds: number }[];
	entries: { day: string; project: string; seconds: number; sessions: number; prompts: number }[] }

/** Rounded to the minute, as 2h 05m. */
export const length = (seconds: number) => { const minutes = Math.round(seconds / 60); return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`; };
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export async function hours(config: ClientConfig, filter: Record<string, string | undefined>, csv: boolean) {
	const query = new URLSearchParams(Object.entries({ ...filter, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<Hours>(config, `/x/hours?${query}`, { timeoutMs: 60_000 });
	if (filter.tag?.trim() && !data.tag) throw new OldMemoryError();
	if (csv) return { data, text: ["day,project,hours,sessions,prompts", ...data.entries.map((e) => [e.day, cell(e.project), (e.seconds / 3600).toFixed(2), e.sessions, e.prompts].join(","))].join("\n") };
	if (data.entries.length === 0) return { data, text: "No work is stored in that time." };
	const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" }), of = Map.groupBy(data.entries, (e) => e.day);
	return { data, text: [`${length(data.seconds)} on ${count(data.days.length, "day")}. Pauses of more than ${data.pause_minutes} minutes are not counted.`,
		...data.days.flatMap((d) => ["", `${weekday.format(new Date(`${d.day}T00:00:00Z`))} ${d.day}  ${length(d.seconds)}`, ...(of.get(d.day) ?? []).map((e) => `  ${length(e.seconds)}  ${e.project}  ${count(e.sessions, "session")}, ${count(e.prompts, "prompt")}`)]),
		...(data.projects.length > 1 ? ["", "Projects", ...data.projects.map((p) => `  ${length(p.seconds)}  ${p.project}`)] : [])].join("\n") };
}
