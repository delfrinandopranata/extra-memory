/** `extra-memory report`: the work of a week or a month as one short Markdown text, to send to someone. Without AI, and without replies, paths, machines or ids. */
import { api, type ClientConfig } from "../client/common";
import { byDue, dayOf, dueNote } from "../client/due";
import { length } from "./hours";
import type { List } from "./lists";
import { type Entry, line } from "./recap";

interface Hours { since: string; seconds: number; days: { day: string }[]; projects: { project: string; seconds: number }[] }
interface Item { task: string; day: string }
interface Part { project: string; seconds: number; sessions: Map<string, { title: string; days: string[] }>; finished: Item[]; next: string[] }

const TIMEOUT_MS = 60_000;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isOpen = (i: Record<string, unknown>) => !["done", "dropped"].includes(String(i.status ?? "").toLowerCase());

export async function report(config: ClientConfig, filter: { project?: string; since?: string; until?: string }, now = new Date()) {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const range = { since: filter.since ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).toISOString(), ...(filter.until === undefined ? {} : { until: filter.until }) };
	const query = new URLSearchParams({ ...range, timezone, ...(filter.project === undefined ? {} : { project: filter.project }) });
	const [recap, hours, work] = await Promise.all([
		api<{ since: string; until: string | null; truncated: boolean; entries: Entry[] }>(config, `/x/recap?${query}`, { timeoutMs: TIMEOUT_MS }),
		api<Hours>(config, `/x/hours?${query}`, { timeoutMs: TIMEOUT_MS }),
		api<{ lists: List[] }>(config, `/x/work-state?${new URLSearchParams({ project: filter.project ?? "*", include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS }),
	]);
	const from = Date.parse(hours.since), to = recap.until ? Date.parse(recap.until) : Number.POSITIVE_INFINITY;
	const first = dayOf(new Date(from)), last = dayOf(new Date(Math.min(to - 1, now.getTime())));
	const projects = new Map<string, Part>();
	const of = (project: string) => { const found: Part = projects.get(project) ?? { project, seconds: 0, sessions: new Map(), finished: [], next: [] }; projects.set(project, found); return found; };
	// The entries come with the newest day first, and a report is read from the start.
	for (const e of [...recap.entries].sort((a, b) => Date.parse(a.first_ts) - Date.parse(b.first_ts))) {
		if (e.client === "note") continue; // a note is no work
		const { sessions } = of(e.project), known = sessions.get(e.session_id);
		if (known) known.days.push(e.day); else sessions.set(e.session_id, { title: e.first_prompt, days: [e.day] });
	}
	for (const p of hours.projects) of(p.project).seconds = p.seconds;
	for (const l of work.lists) for (const i of l.items) {
		const at = Date.parse(String(i.updated)), project = l.project ?? filter.project ?? "";
		if (String(i.status).toLowerCase() === "done" && at >= from && at < to) of(project).finished.push({ task: String(i.task), day: dayOf(new Date(at)) });
	}
	// What is open now says nothing about the end of an earlier time.
	if (to > now.getTime()) for (const l of work.lists) {
		const known = projects.get(l.project ?? filter.project ?? "");
		if (known) known.next.push(...byDue(l.items.filter(isOpen)).map((i) => `${line(String(i.task), 160)}${dueNote(i, dayOf(now)) || (i.status === "doing" ? " (in progress)" : "")}`));
	}
	const parts = [...projects.values()].sort((a, b) => b.seconds - a.seconds || a.project.localeCompare(b.project))
		.map((p) => ({ project: p.project, seconds: p.seconds, finished: p.finished.sort((a, b) => a.day.localeCompare(b.day)), sessions: [...p.sessions.values()], next: p.next }));
	const data = { from: first, to: last, seconds: hours.seconds, days: hours.days.length, truncated: recap.truncated, projects: parts };
	if (parts.length === 0) return { data, text: `No work is stored from ${first} to ${last}.` };
	const list = (title: string, items: string[]) => (items.length === 0 ? [] : [title, "", ...items.map((i) => `- ${i}`), ""]);
	const sessions = parts.reduce((n, p) => n + p.sessions.length, 0), finished = parts.reduce((n, p) => n + p.finished.length, 0);
	return { data, text: [`# Work from ${first} to ${last}`, "", `${length(hours.seconds)} on ${count(hours.days.length, "day")}, ${count(sessions, "session")}${finished > 0 ? `, ${count(finished, "to-do item")} finished` : ""}`, "",
		...parts.flatMap((p) => [`## ${line(p.project, 100)}${p.seconds > 0 ? `, ${length(p.seconds)}` : ""}`, "", ...list("Finished:", p.finished.map((i) => `${line(i.task, 160)} (${i.day})`)),
			...list("Worked on:", p.sessions.map((s) => `${line(s.title, 160)} (${s.days[0]}${s.days.length > 1 ? ` to ${s.days.at(-1)}` : ""})`)), ...list("Open:", p.next)]),
		...(recap.truncated ? ["There is more. Use --since, --until or --project to see less at once."] : [])].join("\n").trimEnd() };
}
