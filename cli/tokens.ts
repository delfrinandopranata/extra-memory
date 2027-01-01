/** `extra-memory tokens`: how many tokens the AI tools used. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError } from "./usage";

export interface Sum { sessions: number; input: number; output: number; cache_read: number; cache_write: number }
export interface Tokens { since: string; totals: Sum; days: (Sum & { day: string })[]; day_count: number; models: (Sum & { model: string })[]; projects: (Sum & { project: string })[]; clients: (Sum & { client: string })[]; machines: (Sum & { machine: string })[];
	/** The 10 whose models wrote most. Missing in a memory from before 2.173.0. */
	sessions?: (Omit<Sum, "sessions"> & { session_id: string; project: string; client: string | null; last_ts: string; first_prompt: string | null })[] }

/** 1,234,567 as "1.2M": enough to compare, and short enough for a table. */
export function short(n: number): string {
	for (const [unit, size] of [["B", 1e9], ["M", 1e6], ["k", 1e3]] as const) if (n >= size * 0.9995) return `${(n / size).toFixed(n < 99.95 * size ? 1 : 0)}${unit}`;
	return String(n);
}

/** What one session took, in a line. */
export const tokenLine = (t: Omit<Sum, "sessions"> & { models: string[] }) => `${short(t.input)} new input, ${short(t.output)} output, ${short(t.cache_read)} from cache, ${short(t.cache_write)} to cache${t.models.length > 0 ? ` (${t.models.join(", ")})` : ""}`;

const COLUMNS = [["new input", "input"], ["output", "output"], ["from cache", "cache_read"], ["to cache", "cache_write"]] as const;

function table(title: string, rows: [string, Omit<Sum, "sessions">][]): string[] {
	if (rows.length === 0) return [];
	const line = (cells: string[], name: string) => `  ${cells.map((c) => c.padStart(10)).join("  ")}  ${name}`;
	return ["", line(COLUMNS.map(([head]) => head), title), ...rows.map(([name, sum]) => line(COLUMNS.map(([, key]) => short(sum[key])), name))];
}

export async function tokens(config: ClientConfig, filter: Record<string, string | undefined>, csv: boolean) {
	const query = new URLSearchParams(Object.entries({ ...filter, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<Tokens>(config, `/x/tokens?${query}`, { timeoutMs: 120_000 }).catch((error) => { throw / 404: /.test(String(error)) ? new OldMemoryError() : error; });
	if (csv) return { data, text: ["day,input,output,cache_read,cache_write", ...data.days.map((d) => [d.day, d.input, d.output, d.cache_read, d.cache_write].join(","))].join("\n") };
	const since = `Since ${data.since.slice(0, 16).replace("T", " ")} UTC${filter.until === undefined ? "" : `, until ${filter.until}`}`;
	if (data.totals.sessions === 0) return { data, text: `${since}: no tokens are stored. Only sessions of Claude Code, Cline, CodeBuddy Code, Codex CLI, Copilot CLI, Factory droid, Gemini CLI, Grok Build, Kilo Code, Kimi Code, Mistral Vibe, Oh My Pi, Open Interpreter, OpenClaw, opencode, Pi and Qwen Code have them.\nRead those of earlier sessions on each machine with: bun client/ingest.ts --all` };
	const { totals } = data, older = data.day_count - data.days.length;
	return { data, text: [`${since}: ${totals.sessions} session${totals.sessions === 1 ? "" : "s"}`, ...table("all", [["together", totals]]),
		...table("model", data.models.map((m) => [m.model, m])), ...table("day", data.days.map((d) => [d.day, d])),
		...(older > 0 ? [`  ${older} earlier days are not shown. See them with --until`] : []),
		...table("project", data.projects.map((p) => [p.project, p])), ...table("AI tool", data.clients.map((c) => [c.client, c])),
		...(data.machines.length > 1 ? table("machine", data.machines.map((m) => [m.machine, m])) : []),
		...(totals.sessions > 1 ? table("session with most output", (data.sessions ?? []).map((s) => [`${s.project}  ${(s.first_prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}  ${s.session_id}`, s])) : [])].join("\n") };
}
