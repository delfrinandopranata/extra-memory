/** `extra-memory overview`: where every project stands: when it was worked on last and at what, and its open to-do items. */
import { api, type ClientConfig } from "../client/common";
import { dayOf, dueOf } from "../client/due";
import type { List } from "./lists";
import { line } from "./recap";
import { UsageError } from "./usage";

interface Project { project: string; sessions: number; last_ts: string }
interface Session { session_id: string; client: string | null; machine: string; last_ts: string; first_prompt: string | null }

const TIMEOUT_MS = 60_000, AT_ONCE = 5, OPEN_SHOWN = 2;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Days of this machine, not times of 24 hours. */
export function ago(ts: string, now: Date): string {
	const at = new Date(ts), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000);
	return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/** The days of an idle time, such as 14d or 2w. */
export function idleOf(text: string): number {
	const given = text.trim().match(/^(\d{1,4})([dw])$/);
	if (!given || Number(given[1]) === 0) throw new UsageError(`--idle must be a number of days or weeks, such as 14d or 2w, not "${text}"`);
	return Number(given[1]) * (given[2] === "w" ? 7 : 1);
}

export async function overview(config: ClientConfig, limit: number, now = new Date(), only: { idle?: number; open?: boolean } = {}) {
	const [{ projects: all }, { lists }] = await Promise.all([
		api<{ projects: Project[] }>(config, "/x/projects", { timeoutMs: TIMEOUT_MS }),
		api<{ lists: List[] }>(config, "/x/work-state?project=*", { timeoutMs: TIMEOUT_MS }),
	]);
	const isOpen = (i: Record<string, unknown>) => !["done", "dropped"].includes(String(i.status ?? "todo").toLowerCase());
	const unfinished = new Set(lists.filter((l) => l.items.some(isOpen)).map((l) => l.project)), start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (only.idle ?? 0) + 1).getTime();
	const projects = all.filter((p) => (only.idle === undefined || Date.parse(p.last_ts) < start) && (!only.open || unfinished.has(p.project)));
	const shown = projects.slice(0, limit), newest = new Map<string, Session | undefined>(), today = dayOf(now);
	for (let i = 0; i < shown.length; i += AT_ONCE) await Promise.all(shown.slice(i, i + AT_ONCE).map(async ({ project }) => {
		const { sessions } = await api<{ sessions: Session[] }>(config, `/x/sessions?${new URLSearchParams({ project, limit: "5" })}`, { timeoutMs: TIMEOUT_MS });
		newest.set(project, sessions.find((s) => s.client !== "note") ?? sessions[0]); // a note is no work, if there is any
	}));
	const data = shown.map((p) => {
		const items = lists.filter((l) => l.project === p.project).flatMap((l) => l.items.map((i) => ({ list: l.list, task: String(i.task), status: String(i.status ?? "todo").toLowerCase(), due: dueOf(i) }))).filter(isOpen);
		const rank = (i: (typeof items)[number]) => (i.due !== null && i.due <= today ? 0 : i.status === "doing" ? 1 : 2);
		const next = [...items].sort((a, b) => rank(a) - rank(b) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
		return { project: p.project, sessions: p.sessions, last_ts: p.last_ts, last_session: newest.get(p.project) ?? null, open: items.length, doing: items.filter((i) => i.status === "doing").length, overdue: items.filter((i) => i.due !== null && i.due < today).length, next: next.slice(0, OPEN_SHOWN) };
	});
	if (data.length === 0) return { data: { total: 0, projects: data }, text: all.length === 0 ? "Nothing is stored yet." : `No project ${only.open ? "with open to-do items " : ""}${only.idle === undefined ? "" : `without work for ${count(only.idle, "day")} or more `}is stored.` };
	const lines = data.map((p) => [`${line(p.project, 100)}  ${ago(p.last_ts, now)}, ${count(p.sessions, "session")}${p.open > 0 ? `, ${count(p.open, "open item")}${p.overdue > 0 ? ` (${p.overdue} overdue)` : ""}` : ""}`,
		...(p.last_session ? [`  last: ${line(p.last_session.first_prompt ?? "", 120)}`] : []),
		...p.next.map((i) => `  next: ${line(i.task, 120)}${i.due === null ? (i.status === "doing" ? " (in progress)" : "") : i.due < today ? ` (overdue since ${i.due})` : i.due === today ? " (due today)" : ` (due ${i.due})`}`)].join("\n"));
	if (projects.length > data.length) lines.push(`${data.length} of ${projects.length} projects. Show more with --limit, up to 50.`);
	return { data: { total: projects.length, projects: data }, text: lines.join("\n\n") };
}
