/** `extra-memory sessions --csv`: the sessions as comma-separated values, for a spreadsheet. */
import { cell } from "./hours";

export interface Row { session_id: string; project: string; machine: string; client?: string | null; first_ts: string; last_ts: string; events: number; first_prompt: string | null; tags?: string[] }
export interface Page { sessions: Row[]; next_offset?: number | null }

const minute = (ts: string) => ts.slice(0, 16).replace("T", " ");

/** Every page of the list, or only as many as asked for. Work that is stored meanwhile moves the pages, so one can come twice. */
export async function everyPage<P extends Page>(ask: (limit: number, offset?: number) => Promise<P>, most = Infinity): Promise<P> {
	const size = Math.min(100, most), rows = new Map<string, Row>();
	const first = await ask(size);
	let next: Page = first, at = 0;
	for (;;) {
		for (const s of next.sessions) if (rows.size < most) rows.set(s.session_id, s);
		if (next.next_offset == null || next.next_offset <= at || rows.size >= most) break;
		at = next.next_offset;
		next = await ask(size, at);
	}
	return { ...first, sessions: [...rows.values()], next_offset: next.next_offset ?? null };
}

export const csvOf = (sessions: Row[]) => ["start,end,project,machine,tool,tags,title,session",
	...sessions.map((s) => [minute(s.first_ts), minute(s.last_ts), s.project, s.machine, s.client ?? "", (s.tags ?? []).join(" "), (s.first_prompt ?? "").replace(/\s+/g, " ").trim(), s.session_id].map(cell).join(","))].join("\n");
