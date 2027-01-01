/** `extra-memory overview`: where every project stands: when it was worked on last and at what, and its open to-do items. */
import { api, type ClientConfig } from "../client/common";
import { dayOf, dueOf } from "../client/due";
import type { List } from "./lists";
import { line } from "./recap";

interface Project { project: string; sessions: number; last_ts: string }
interface Session { session_id: string; client: string | null; machine: string; last_ts: string; first_prompt: string | null }

const TIMEOUT_MS = 60_000, AT_ONCE = 5, OPEN_SHOWN = 2;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Days of this machine, not times of 24 hours. */
export function ago(ts: string, now: Date): string {
	const at = new Date(ts), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000);
	return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

export async function overview(config: ClientConfig, limit: number, now = new Date()) {
	const [{ projects }, { lists }] = await Promise.all([
		api<{ projects: Project[] }>(config, "/x/projects", { timeoutMs: TIMEOUT_MS }),
		api<{ lists: List[] }>(config, "/x/work-state?project=*", { timeoutMs: TIMEOUT_MS }),
	]);
	const shown = projects.slice(0, limit), newest = new Map<string, Session | undefined>(), today = dayOf(now);
	for (let i = 0; i < shown.length; i += AT_ONCE) await Promise.all(shown.slice(i, i + AT_ONCE).map(async ({ project }) => {
		const { sessions } = await api<{ sessions: Session[] }>(config, `/x/sessions?${new URLSearchParams({ project, limit: "5" })}`, { timeoutMs: TIMEOUT_MS });
		newest.set(project, sessions.find((s) => s.client !== "note") ?? sessions[0]); // a note is no work, if there is any
	}));
	const data = shown.map((p) => {
		const items = lists.filter((l) => l.project === p.project).flatMap((l) => l.items.map((i) => ({ list: l.list, task: String(i.task), status: String(i.status ?? "todo").toLowerCase(), due: dueOf(i) }))).filter((i) => !["done", "dropped"].includes(i.status));
		const rank = (i: (typeof items)[number]) => (i.due !== null && i.due <= today ? 0 : i.status === "doing" ? 1 : 2);
		const next = [...items].sort((a, b) => rank(a) - rank(b) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
		return { project: p.project, sessions: p.sessions, last_ts: p.last_ts, last_session: newest.get(p.project) ?? null, open: items.length, doing: items.filter((i) => i.status === "doing").length, overdue: items.filter((i) => i.due !== null && i.due < today).length, next: next.slice(0, OPEN_SHOWN) };
	});
	if (data.length === 0) return { data: { total: 0, projects: data }, text: "Nothing is stored yet." };
	const lines = data.map((p) => [`${line(p.project, 100)}  ${ago(p.last_ts, now)}, ${count(p.sessions, "session")}${p.open > 0 ? `, ${count(p.open, "open item")}${p.overdue > 0 ? ` (${p.overdue} overdue)` : ""}` : ""}`,
		...(p.last_session ? [`  last: ${line(p.last_session.first_prompt ?? "", 120)}`] : []),
		...p.next.map((i) => `  next: ${line(i.task, 120)}${i.due === null ? (i.status === "doing" ? " (in progress)" : "") : i.due < today ? ` (overdue since ${i.due})` : i.due === today ? " (due today)" : ` (due ${i.due})`}`)].join("\n"));
	if (projects.length > data.length) lines.push(`${data.length} of ${projects.length} projects. Show more with --limit, up to 50.`);
	return { data: { total: projects.length, projects: data }, text: lines.join("\n\n") };
}
