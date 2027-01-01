/** What was done on each day, as Markdown. Put together from stored text, without AI. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError } from "./usage";

export interface Entry {
	day: string; project: string; session_id: string; machine: string; client: string | null;
	first_ts: string; last_ts: string; events: number; prompts: number; first_prompt: string; last_reply: string | null;
	/** Missing from an API before 2.42.0. */
	files_changed?: number; files?: string[];
}
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** One line of plain text: stored text must not turn into headings or lists of this document. */
export const line = (text: string, max: number) => {
	const flat = text.replace(/\s+/g, " ").trim();
	return (flat.length > max ? `${flat.slice(0, max)}…` : flat).replace(/[\\`*_<>[\]#|]/g, "\\$&");
};

export function render(entries: Entry[], timeZone: string): string {
	const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
	const out: string[] = [];
	for (const [day, ofDay] of Map.groupBy(entries, (e) => e.day)) {
		const name = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long" }).format(new Date(`${day}T00:00:00Z`));
		out.push(`## ${name} ${day}`, "", `${count(ofDay.length, "session")}, ${count(ofDay.reduce((n, e) => n + e.prompts, 0), "prompt")}`, "");
		for (const [project, sessions] of Map.groupBy(ofDay, (e) => e.project)) {
			out.push(`### ${line(project, 100)}`, "");
			for (const e of sessions) {
				const [from, to] = [clock.format(new Date(e.first_ts)), clock.format(new Date(e.last_ts))];
				out.push(`- ${from === to ? from : `${from} to ${to}`}: ${line(e.first_prompt, 160)} (${e.client ? `${e.client} on ` : ""}${line(e.machine, 60)}, ${count(e.prompts, "prompt")})`);
				if (e.files?.length) {
					const shown = e.files.slice(0, 5), more = (e.files_changed ?? e.files.length) - shown.length;
					out.push(`  - Changed: ${shown.map((f) => line(f, 120)).join(", ")}${more > 0 ? ` and ${more} more` : ""}`);
				}
				if (e.last_reply?.trim()) out.push(`  - Last reply: ${line(e.last_reply, 200)}`);
			}
			out.push("");
		}
	}
	return out.join("\n").trimEnd();
}

export async function recap(config: ClientConfig, { since, ...filter }: Record<"project" | "machine" | "client" | "since" | "until", string | undefined> & { tag?: string }) {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const start = new Date();
	start.setHours(0, 0, 0, 0);
	start.setDate(start.getDate() - 6);
	const query = new URLSearchParams(Object.entries({ ...filter, since: since ?? start.toISOString(), timezone }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ tag?: string; entries: Entry[]; truncated: boolean; files_truncated?: boolean }>(config, `/x/recap?${query}`, { timeoutMs: 60_000 });
	if (filter.tag?.trim() && !data.tag) throw new OldMemoryError();
	const text = data.entries.length === 0 ? "No sessions match." : `# Recap\n\n${render(data.entries, timezone)}`;
	const less = "Use --since, --until or --project to see less at once.";
	if (data.truncated) return { data, text: `${text}\n\nThere is more. ${less}` };
	return { data, text: data.files_truncated ? `${text}\n\nOnly the newest 5,000 changes of files were read, so older sessions can miss some. ${less}` : text };
}
