/** `extra-memory when`: in which days, weeks or months something came up. */
import { api, type ClientConfig } from "../client/common";

type Unit = "day" | "week" | "month";
interface Match { ts: string; session_id: string; project: string }
interface When { project: string | null; unit: Unit; matches: number; sessions: number; first: Match; last: Match; periods: { start: string; matches: number; sessions: number }[]; projects: { project: string; matches: number; sessions: number }[] }

const WIDTH = 30;
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The start of each period from the first to the last, also of those with nothing in them. */
export function periodsBetween(first: string, last: string, unit: Unit): string[] {
	const starts: string[] = [];
	for (const day = new Date(`${first}T00:00:00Z`); starts.push(day.toISOString().slice(0, 10)), starts.at(-1)! < last; ) {
		if (unit === "month") day.setUTCMonth(day.getUTCMonth() + 1);
		else day.setUTCDate(day.getUTCDate() + (unit === "week" ? 7 : 1));
	}
	return starts;
}

export async function when(config: ClientConfig, words: string, filter: Record<string, string | undefined>) {
	const query = new URLSearchParams(Object.entries({ ...filter, query: words, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<When>(config, `/x/when?${query}`, { timeoutMs: 60_000 });
	if (data.matches === 0) return { data, text: `"${words}" did not come up in ${data.project === null ? "any project" : `project ${data.project}. Look in every project with --project '*'`}.` };
	const of = new Map(data.periods.map((p) => [p.start, p])), most = Math.max(...data.periods.map((p) => p.sessions));
	const starts = periodsBetween(data.periods[0]!.start, data.periods.at(-1)!.start, data.unit);
	const end = (title: string, m: Match) => `${title}  ${m.ts.slice(0, 16).replace("T", " ")}  ${data.project === null ? `${m.project}  ` : ""}session ${m.session_id}`;
	return { data, text: [`${count(data.matches, "match", "matches")} in ${count(data.sessions, "session")}, per ${data.unit}`, "",
		...starts.map((start) => {
			const p = of.get(start), name = data.unit === "month" ? start.slice(0, 7) : start;
			return p ? `${name}  ${"#".repeat(Math.max(1, Math.round((p.sessions / most) * WIDTH)))} ${count(p.sessions, "session")}` : name;
		}), "", end("First", data.first), end("Last ", data.last),
		...(data.projects.length > 1 ? ["", "Projects", ...data.projects.map((p) => `  ${p.project}: ${count(p.sessions, "session")}`)] : [])].join("\n") };
}
