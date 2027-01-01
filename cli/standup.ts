/** `extra-memory standup`: the last day with work, what is in progress and what is due, as short Markdown to say or paste. Without AI. */
import { api, type ClientConfig } from "../client/common";
import { byDue, dayOf, dueNote, dueOf, finishedAt } from "../client/due";
import type { List } from "./lists";
import { checkTag } from "./history";
import { line, type Entry } from "./recap";

interface Item { project: string; list: string; task: string; status: string; due: string | null }

const TIMEOUT_MS = 60_000, DAYS = 14;
const atDay = (day: string) => new Date(`${day}T00:00:00Z`);
const weekday = (day: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long" }).format(atDay(day));

export async function standup(config: ClientConfig, project: string | undefined, tag?: string, now = new Date()) {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone, today = dayOf(now);
	const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - DAYS).toISOString();
	const [recap, work] = await Promise.all([
		api<{ tag?: string; entries: Entry[] }>(config, `/x/recap?${new URLSearchParams({ ...(project === undefined ? {} : { project }), ...(tag === undefined ? {} : { tag }), since, timezone })}`, { timeoutMs: TIMEOUT_MS }),
		// A to-do item has no tag, so it can't be said whose it is.
		tag !== undefined ? { lists: [] } : api<{ lists: List[] }>(config, `/x/work-state?${new URLSearchParams({ project: project ?? "*", include_closed: "true" })}`, { timeoutMs: TIMEOUT_MS }),
	]);
	checkTag(tag, recap);
	// A note is no work.
	const sessions = recap.entries.filter((e) => e.client !== "note" && e.day <= today), last = sessions.map((e) => e.day).filter((d) => d < today).sort().at(-1) ?? null;
	const items = work.lists.flatMap((l) => byDue(l.items).map((i) => ({ item: i, project: l.project ?? project ?? "", list: l.list, task: String(i.task), status: String(i.status ?? "todo").toLowerCase(), due: dueOf(i), on: finishedAt(i).map((at) => dayOf(at)) })));
	const open = items.filter((i) => !["done", "dropped"].includes(i.status));
	const next = [...open.filter((i) => i.due !== null && i.due <= today), ...open.filter((i) => i.status === "doing" && !(i.due !== null && i.due <= today))];
	const shown = (i: (typeof items)[number]): Item => ({ project: i.project, list: i.list, task: i.task, status: i.status, due: i.due });
	const name = (p: string) => (project === undefined ? `${line(p, 100)}: ` : "");
	const days = [last, today].filter((d): d is string => d !== null).map((day) => ({ day, sessions: sessions.filter((e) => e.day === day), finished: items.filter((i) => i.on.includes(day)).map((i) => ({ ...i, status: "done" })) }));
	const out = days.filter((d) => d.sessions.length + d.finished.length > 0).flatMap((d) => [`## ${d.day === today ? "Today" : weekday(d.day)} ${d.day}`, "",
		...d.finished.map((i) => `- ${name(i.project)}Done: ${line(i.task, 160)}`),
		...d.sessions.map((e) => `- ${name(e.project)}${line(e.first_prompt, 120)}${e.files_changed ? ` (${e.files_changed} ${e.files_changed === 1 ? "file" : "files"} changed)` : ""}`), ""]);
	if (next.length > 0) out.push("## Next", "", ...next.map((i) => `- ${name(i.project)}${line(i.task, 160)}${dueNote(i.item, today) || " (in progress)"}`), "");
	return { data: { today, last_day: last, days: days.map((d) => ({ day: d.day, finished: d.finished.map(shown), sessions: d.sessions })), next: next.map(shown) },
		text: out.length === 0 ? tag !== undefined ? `No work with the tag #${recap.tag ?? tag} in the last ${DAYS} days.` : `No work in the last ${DAYS} days, and nothing is in progress or due.` : out.join("\n").trimEnd() };
}
