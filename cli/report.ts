/** `extra-memory report`: the work of a week or a month as one short Markdown text or web page, to send to someone. Without AI, and without replies, paths, machines or ids. */
import { api, type ClientConfig } from "../client/common";
import { byDue, dayOf, dueNote } from "../client/due";
import { amount, length, rounded } from "./hours";
import type { List } from "./lists";
import { escape, page } from "./page";
import { costs, readPrices, short, type Sum, type Tokens } from "./tokens";
import { OldMemoryError } from "./usage";
import { type Entry, line } from "./recap";

interface Hours { tag?: string; since: string; pause_minutes?: number; seconds: number; days: { day: string; seconds: number }[]; projects: { project: string; seconds: number }[]; entries: { project: string; seconds: number }[] }
interface Item { task: string; day: string }
interface Open { task: string; note: string }
interface Part { project: string; seconds: number; sessions: Map<string, { title: string; days: string[] }>; finished: Item[]; next: Open[] }

const TIMEOUT_MS = 60_000;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isOpen = (i: Record<string, unknown>) => !["done", "dropped"].includes(String(i.status ?? "").toLowerCase());

/** What the AI models read, from the cache too, and wrote, and its cost when the prices are given. */
interface Used { read: number; written: number; cost?: number; without_price?: string[] }
const used = (sum: Sum): Used => ({ read: sum.input + sum.cache_read + sum.cache_write, written: sum.output });
export function usedLine(t: Used): string {
	const missing = t.without_price ?? [];
	return `AI models read ${short(t.read)} tokens and wrote ${short(t.written)}${t.cost === undefined ? "" : `, for ${t.cost.toFixed(2)}${missing.length > 0 ? ` without ${missing.join(", ")}, as a price is missing` : ""}`}`;
}

export interface Report { tokens?: Used; from: string; to: string; rate?: number; round_minutes?: number; amount?: number; seconds: number; days: number; truncated: boolean; projects: { project: string; seconds: number; amount?: number; tokens?: Used; finished: Item[]; sessions: { title: string; days: string[] }[]; next: Open[] }[] }

const MORE = "There is more. Use --since, --until or --project to see less at once.";
/** The time of a part, and what it costs when the report has a rate. */
export const time = (seconds: number, rate?: number) => `${length(seconds)}${rate === undefined ? "" : `, ${amount(seconds, rate)}`}`;
export const during = (days: string[]) => `${days[0]}${days.length > 1 ? ` to ${days.at(-1)}` : ""}`;

export function totals(r: Report): string {
	const sessions = r.projects.reduce((n, p) => n + p.sessions.length, 0), finished = r.projects.reduce((n, p) => n + p.finished.length, 0);
	return `${length(r.seconds)} on ${count(r.days, "day")}${r.rate === undefined ? "" : `, ${amount(r.seconds, r.rate)} at ${r.rate} an hour`}${r.round_minutes === undefined ? "" : ` (each day rounded up to steps of ${count(r.round_minutes, "minute")})`}, ${count(sessions, "session")}${finished > 0 ? `, ${count(finished, "to-do item")} finished` : ""}`;
}

/** The same as one web page, without scripts or anything from the network, to print or to save as PDF. */
function webReport(r: Report): string {
	const text = (given: string) => { const flat = given.replace(/\s+/g, " ").trim(); return escape(flat.length > 160 ? `${flat.slice(0, 160)}…` : flat); };
	const list = (title: string, items: string[]) => (items.length === 0 ? "" : `<h3>${title}</h3><ul>${items.map((i) => `<li dir="auto">${i}</li>`).join("")}</ul>`);
	const soft = (note: string) => `<span class="soft">${escape(note)}</span>`, title = `Work from ${r.from} to ${r.to}`;
	return page(title, `<h1>${title}</h1><p>${totals(r)}</p>${r.tokens ? `<p>${escape(usedLine(r.tokens))}.</p>` : ""}
${r.projects.map((p) => `<section><h2 dir="auto">${text(p.project)}${p.seconds > 0 ? ` ${soft(time(p.seconds, r.rate))}` : ""}</h2>${p.tokens ? `<p class="soft">${escape(usedLine(p.tokens))}</p>` : ""}${list("Finished", p.finished.map((i) => `${text(i.task)} ${soft(i.day)}`))}${
		list("Worked on", p.sessions.map((s) => `${text(s.title)} ${soft(during(s.days))}`))}${list("Open", p.next.map((i) => `${text(i.task)}${soft(i.note)}`))}</section>`).join("\n")}${r.truncated ? `\n<p>${MORE}</p>` : ""}`,
		"h2{font-size:1.2rem;border-bottom:1px solid var(--line)}h3{font-size:1rem;margin:.75rem 0 0}ul{margin:.25rem 0;padding-left:1.25rem}li,h2,h3{break-inside:avoid}h2,h3{break-after:avoid}");
}

export async function report(config: ClientConfig, filter: { project?: string; tag?: string; since?: string; until?: string; rate?: number; pause?: string; round?: number; tokens?: boolean; prices?: string }, html = false, now = new Date()) {
	const prices = filter.prices === undefined ? undefined : await readPrices(filter.prices);
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const range = { since: filter.since ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).toISOString(), ...(filter.until === undefined ? {} : { until: filter.until }) };
	const query = new URLSearchParams({ ...range, timezone, ...(filter.project === undefined ? {} : { project: filter.project }), ...(filter.tag === undefined ? {} : { tag: filter.tag }) });
	const [recap, counts, work, counted] = await Promise.all([
		api<{ tag?: string; since: string; until: string | null; truncated: boolean; entries: Entry[] }>(config, `/x/recap?${query}`, { timeoutMs: TIMEOUT_MS }),
		api<Hours>(config, `/x/hours?${query}${filter.pause === undefined ? "" : `&pause=${filter.pause}`}`, { timeoutMs: TIMEOUT_MS }),
		// A to-do item has no tag, so it can't be said whose it is.
		filter.tag !== undefined ? { lists: [] } : api<{ lists: List[] }>(config, `/x/work-state?${new URLSearchParams({ project: filter.project ?? "*", include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS }),
		filter.tokens || prices ? api<Tokens>(config, `/x/tokens?${query}`, { timeoutMs: TIMEOUT_MS }).catch((error) => { throw / 404: /.test(String(error)) ? new OldMemoryError() : error; }) : undefined,
	]);
	if (filter.tag?.trim() && (!recap.tag || !counts.tag)) throw new OldMemoryError();
	if (filter.pause !== undefined && counts.pause_minutes !== Number(filter.pause)) throw new OldMemoryError();
	const hours = filter.round === undefined ? counts : rounded(counts, filter.round);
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
		if (known) known.next.push(...byDue(l.items.filter(isOpen)).map((i) => ({ task: String(i.task), note: dueNote(i, dayOf(now)) || (i.status === "doing" ? " (in progress)" : "") })));
	}
	const { rate } = filter, cost = (seconds: number) => (rate === undefined ? {} : { amount: Number(amount(seconds, rate)) });
	const spent = (models?: Tokens["models"]) => { if (!prices || !models) return {}; const { total, without_price } = costs(models, prices); return { cost: total, without_price }; };
	const taken = new Map(counted?.projects.map((p) => [p.project, { tokens: { ...used(p), ...spent(p.models) } }]));
	const parts = [...projects.values()].sort((a, b) => b.seconds - a.seconds || a.project.localeCompare(b.project))
		.map((p) => ({ project: p.project, seconds: p.seconds, ...cost(p.seconds), ...taken.get(p.project), finished: p.finished.sort((a, b) => a.day.localeCompare(b.day)), sessions: [...p.sessions.values()], next: p.next }));
	const data: Report = { from: first, to: last, ...(rate === undefined ? {} : { rate }), ...(filter.round === undefined ? {} : { round_minutes: filter.round }), seconds: hours.seconds, ...cost(hours.seconds), days: hours.days.length, truncated: recap.truncated,
		...(counted && { tokens: { ...used(counted.totals), ...spent(counted.models) } }), projects: parts };
	// Apart from the data, which is made to be sent.
	const ids = new Map([...projects.values()].map((p) => [p.project, [...p.sessions.keys()]]));
	if (parts.length === 0) return { data, ids, text: `No work ${filter.tag === undefined ? "" : `with the tag #${recap.tag ?? filter.tag} `}is stored from ${first} to ${last}.` };
	if (html) return { data, ids, text: webReport(data) };
	const list = (title: string, items: string[]) => (items.length === 0 ? [] : [title, "", ...items.map((i) => `- ${i}`), ""]);
	return { data, ids, text: [`# Work from ${first} to ${last}`, "", totals(data), "", ...(data.tokens ? [`${usedLine(data.tokens)}.`, ""] : []),
		...parts.flatMap((p) => [`## ${line(p.project, 100)}${p.seconds > 0 ? `, ${time(p.seconds, rate)}` : ""}`, "", ...(p.tokens ? [`${usedLine(p.tokens)}.`, ""] : []), ...list("Finished:", p.finished.map((i) => `${line(i.task, 160)} (${i.day})`)),
			...list("Worked on:", p.sessions.map((s) => `${line(s.title, 160)} (${during(s.days)})`)), ...list("Open:", p.next.map((i) => `${line(i.task, 160)}${i.note}`))]),
		...(recap.truncated ? [MORE] : [])].join("\n").trimEnd() };
}
