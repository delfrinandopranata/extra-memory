/** `extra-memory hours`: how long was worked on each day and project, from the times of the stored events. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError, UsageError } from "./usage";

interface Group { /** Of a session. */ project?: string; title?: string | null; name: string | null; seconds: number; sessions: number; prompts: number }
interface Hours { tag?: string; by?: string; groups?: Group[]; since: string; until?: string | null; pause_minutes: number; seconds: number; days: { day: string; seconds: number }[]; projects: { project: string; seconds: number }[];
	entries: { day: string; project: string; seconds: number; sessions: number; prompts: number }[] }

/** Rounded to the minute, as 2h 05m. */
export const length = (seconds: number) => { const minutes = Math.round(seconds / 60); return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`; };
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** A spreadsheet takes a text with one of these signs in front for a formula, and would run it. */
const safe = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
export const cell = (given: string) => { const text = safe(given); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };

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

/** What a time costs at a rate for an hour. It counts whole minutes, as the time is shown. */
export const amount = (seconds: number, rate: number) => (Math.round(Math.round(seconds / 60) * rate * 100 / 60) / 100).toFixed(2);

/** The rate for an hour, such as 90 or 90.50. */
export function rateOf(text: string): number {
	if (!/^\d{1,9}(\.\d{1,2})?$/.test(text) || Number(text) === 0) throw new UsageError(`--rate must be an amount for an hour, such as 90 or 90.50, not "${text}"`);
	return Number(text);
}

/** The longest pause that still counts as work, in minutes. */
export function pauseOf(text: string): string {
	if (!/^\d{1,3}$/.test(text) || Number(text) < 1 || Number(text) > 240) throw new UsageError(`--pause must be a whole number of minutes from 1 to 240, not "${text}"`);
	return String(Number(text));
}

/** The step that each day is rounded up to, in minutes. */
export function roundOf(text: string): number {
	if (!/^\d{1,2}$/.test(text) || Number(text) < 1 || Number(text) > 60) throw new UsageError(`--round must be a whole number of minutes from 1 to 60, not "${text}"`);
	return Number(text);
}

/** Each day, and each project of a day, rounded up to whole steps, and the sums of those. A day without time stays without. */
export function rounded<T extends { seconds: number; days: { day: string; seconds: number }[]; projects: { project: string; seconds: number }[]; entries: { project: string; seconds: number }[] }>(given: T, minutes: number) {
	// From the minutes that are shown: 30 minutes and 10 seconds are not 45.
	const up = <P extends { seconds: number }>(part: P): P => ({ ...part, seconds: Math.ceil(Math.round(part.seconds / 60) / minutes) * minutes * 60 }), sum = (parts: { seconds: number }[]) => parts.reduce((n, p) => n + p.seconds, 0);
	const days = given.days.map(up), entries = given.entries.map(up);
	return { ...given, round_minutes: minutes, seconds: sum(days), days, entries, projects: given.projects.map((p) => ({ ...p, seconds: sum(entries.filter((e) => e.project === p.project)) })).sort((a, b) => b.seconds - a.seconds) };
}

/** The hours of an agreed time, such as 40 or 7.5. */
export function budgetOf(text: string): number {
	if (!/^\d{1,5}(\.\d{1,2})?$/.test(text) || Number(text) === 0) throw new UsageError(`--budget must be a number of hours, such as 40 or 7.5, not "${text}"`);
	return Number(text);
}

/** How much of an agreed time is used. It counts whole minutes, as the time is shown. */
export function withBudget<T extends { data: { seconds: number }; text: string }>(result: T, hours: number) {
	const agreed = Math.round(hours * 60), used = Math.round(result.data.seconds / 60), left = agreed - used;
	return { data: { ...result.data, budget: { hours, seconds_left: left * 60 } }, text: `${length(used * 60)} of ${length(agreed * 60)} used (${Math.floor((used * 100) / agreed)}%), ${left < 0 ? `${length(-left * 60)} over` : `${length(left * 60)} left`}\n\n${result.text}` };
}

export const GROUPINGS = ["tag", "client", "machine", "session"] as const;
export type By = (typeof GROUPINGS)[number];

/** The hours of each tag, AI tool, machine or session, for a look over all clients at once. */
export async function hoursBy(config: ClientConfig, filter: Record<string, string | undefined>, by: By, csv: boolean, rate?: number | ReadonlyMap<string, number>) {
	const query = new URLSearchParams(Object.entries({ ...filter, by } as Record<string, string | undefined>).filter((e): e is [string, string] => e[1] !== undefined));
	const given = await api<Hours>(config, `/x/hours?${query}`, { timeoutMs: 60_000 });
	if (!given.groups || (filter.tag?.trim() && !given.tag) || (filter.pause !== undefined && given.pause_minutes !== Number(filter.pause))) throw new OldMemoryError();
	const whole = typeof rate === "number" ? rate : undefined, rateFor = (g: Group) => (typeof rate === "object" ? rate.get(g.name ?? "") : rate), price = (g: Group) => { const own = rateFor(g); return own === undefined ? "" : amount(g.seconds, own); };
	const groups = given.groups.map((g) => { const own = rateFor(g); return own === undefined ? g : { ...g, ...(whole === undefined ? { rate: own } : {}), amount: Number(amount(g.seconds, own)) }; }), widest = Math.max(0, ...groups.map((g) => price(g).length));
	const data = { by, since: given.since, until: given.until ?? null, pause_minutes: given.pause_minutes, seconds: given.seconds, ...(given.tag ? { tag: given.tag } : {}), ...(whole === undefined ? {} : { rate: whole }), groups };
	if (csv) return { data, text: [`${by}${by === "session" ? ",project,title" : ""},hours,sessions,prompts${rate === undefined ? "" : ",amount"}`, ...groups.map((g) => [cell(g.name ?? ""), ...(by === "session" ? [cell(g.project ?? ""), cell((g.title ?? "").replace(/\s+/g, " ").trim())] : []), (g.seconds / 3600).toFixed(2), g.sessions, g.prompts, ...(rate === undefined ? [] : [price(g)])].join(","))].join("\n") };
	if (groups.length === 0) return { data, text: "No work is stored in that time." };
	const none = { tag: "without a tag", client: "unknown AI tool", machine: "unknown machine", session: "unknown session" }[by];
	const title = (g: Group) => { const flat = (g.title ?? "").replace(/\s+/g, " ").trim(); return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat; };
	return { data, text: [`${length(given.seconds)} in all${whole === undefined ? "" : `, ${amount(given.seconds, whole)} at ${whole} an hour`}. Pauses of more than ${given.pause_minutes} minutes are not counted.`, "",
		...groups.map((g) => `  ${length(g.seconds)}${rate === undefined ? "" : `  ${whole === undefined ? price(g).padStart(widest) : price(g)}`}  ${by === "session" ? `${g.project ?? ""}  ${title(g)}  ${count(g.prompts, "prompt")}\n    session ${g.name}` : `${g.name === null ? none : by === "tag" ? `#${g.name}` : g.name}  ${count(g.sessions, "session")}, ${count(g.prompts, "prompt")}`}`),
		...(by === "session" && groups.length === 100 ? ["", "These are the 100 longest. See others with --project, --tag, --since or --until."] : []),
		...(groups.length > 1 ? ["", `Work at the same time${by === "tag" ? ", or with two tags," : ""} counts for each, so they can add up to more.`] : [])].join("\n") };
}

/** The time just before one, and as long. Before whole months, of UTC or of this machine, come as many whole months, also when those have fewer days. */
export function timeBefore(since: string, until: string | null, now = new Date()): { since: string; until: string } {
	const from = new Date(since), to = until === null ? now : new Date(until), first = (d: Date) => d.toISOString().slice(8) === "01T00:00:00.000Z";
	const here = (d: Date) => d.getDate() === 1 && d.getTime() === new Date(d.getFullYear(), d.getMonth(), 1).getTime(), local = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
	const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
	const start = first(from) && first(to) && months > 0 ? Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - months, 1)
		: here(from) && here(to) && local > 0 ? new Date(from.getFullYear(), from.getMonth() - local, 1).getTime() : from.getTime() - Math.max(0, to.getTime() - from.getTime());
	return { since: new Date(start).toISOString(), until: from.toISOString() };
}

/** The same hours, and how they differ from those of the time before. */
export async function comparedHours(config: ClientConfig, filter: Record<string, string | undefined>, per?: Per, rate?: number, now = new Date(), round?: number) {
	const { data, text } = await hours(config, filter, false, per, rate, round), before = timeBefore(data.since, data.until ?? null, now);
	const { data: past } = await hours(config, { ...filter, ...before }, false, undefined, undefined, round), pastDays = "days" in past ? past.days.length : 0, was = new Map(past.projects.map((p) => [p.project, p.seconds])), is = new Map(data.projects.map((p) => [p.project, p.seconds]));
	// From the minutes that are shown, so that the numbers add up.
	const minutes = (seconds: number) => Math.round(seconds / 60), change = (a: number, b: number) => { const d = minutes(a) - minutes(b); return d === 0 ? "the same" : `${length(Math.abs(d) * 60)} ${d > 0 ? "more" : "less"}`; };
	const projects = [...new Set([...is.keys(), ...was.keys()])].map((project) => ({ project, seconds: is.get(project) ?? 0, before: was.get(project) ?? 0 })).sort((a, b) => Math.abs(b.seconds - b.before) - Math.abs(a.seconds - a.before) || a.project.localeCompare(b.project));
	const moment = (ts: string) => ts.slice(0, 16).replace("T", " ");
	return { data: { ...data, compared: { ...before, seconds: past.seconds, days: pastDays, projects } }, text: [text, "", `Compared with ${moment(before.since)} to ${moment(before.until)} UTC: ${change(data.seconds, past.seconds)}, it was ${length(past.seconds)} on ${count(pastDays, "day")}`,
		...(projects.length > 1 ? projects.map((p) => `  ${change(p.seconds, p.before)}  ${p.project}, it was ${length(p.before)}`) : [])].join("\n") };
}

export async function hours(config: ClientConfig, filter: Record<string, string | undefined>, csv: boolean, per?: Per, rate?: number, round?: number) {
	const query = new URLSearchParams(Object.entries({ ...filter, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const reply = await api<Hours>(config, `/x/hours?${query}`, { timeoutMs: 60_000 }), given = round === undefined ? reply : rounded(reply, round);
	if ((filter.tag?.trim() && !given.tag) || (filter.pause !== undefined && given.pause_minutes !== Number(filter.pause))) throw new OldMemoryError();
	const priced = <T extends { seconds: number }>(part: T) => (rate === undefined ? part : { ...part, amount: Number(amount(part.seconds, rate)) });
	const cost = (seconds: number) => (rate === undefined ? "" : `  ${amount(seconds, rate)}`), column = rate === undefined ? "" : ",amount", value = (seconds: number) => (rate === undefined ? [] : [amount(seconds, rate)]);
	const data = { ...priced(given), ...(rate === undefined ? {} : { rate }), days: given.days.map(priced), projects: given.projects.map(priced), entries: given.entries.map(priced) };
	const total = `${length(data.seconds)} on ${count(data.days.length, "day")}${rate === undefined ? "" : `, ${amount(data.seconds, rate)} at ${rate} an hour`}. Pauses of more than ${data.pause_minutes} minutes are not counted.${round === undefined ? "" : ` Each day is rounded up to steps of ${count(round, "minute")}.`}`;
	const sums = data.projects.length > 1 ? ["", "Projects", ...data.projects.map((p) => `  ${length(p.seconds)}${cost(p.seconds)}  ${p.project}`)] : [];
	if (per !== undefined && (csv || data.entries.length > 0)) {
		const periods = inPeriods(data, per).map((p) => ({ ...priced(p), projects: p.projects.map(priced) })), { days: _, entries: __, ...rest } = data;
		return { data: { ...rest, per, periods }, text: (csv ? [`${per},project,hours,prompts${column}`, ...periods.flatMap((p) => p.projects.map((e) => [p.start, cell(e.project), (e.seconds / 3600).toFixed(2), e.prompts, ...value(e.seconds)].join(",")))]
			: [total, ...periods.flatMap((p) => ["", `${per === "week" ? "Week from " : ""}${p.start}  ${length(p.seconds)} on ${count(p.days, "day")}${cost(p.seconds)}`, ...p.projects.map((e) => `  ${length(e.seconds)}${cost(e.seconds)}  ${e.project}  ${count(e.prompts, "prompt")}`)]), ...sums]).join("\n") };
	}
	if (csv) return { data, text: [`day,project,hours,sessions,prompts${column}`, ...data.entries.map((e) => [e.day, cell(e.project), (e.seconds / 3600).toFixed(2), e.sessions, e.prompts, ...value(e.seconds)].join(","))].join("\n") };
	if (data.entries.length === 0) return { data, text: "No work is stored in that time." };
	const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" }), of = Map.groupBy(data.entries, (e) => e.day);
	return { data, text: [total,
		...data.days.flatMap((d) => ["", `${weekday.format(new Date(`${d.day}T00:00:00Z`))} ${d.day}  ${length(d.seconds)}${cost(d.seconds)}`, ...(of.get(d.day) ?? []).map((e) => `  ${length(e.seconds)}${cost(e.seconds)}  ${e.project}  ${count(e.sessions, "session")}, ${count(e.prompts, "prompt")}`)]),
		...sums].join("\n") };
}
