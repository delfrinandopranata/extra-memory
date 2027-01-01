/** `extra-memory session <id> --markdown`: a whole session as a document, with every text in full. */
import { api, type ClientConfig } from "../client/common";
import { OldMemoryError } from "./usage";

export interface Entry { uuid?: string; ts: string; kind: string; tool: string | null; text: string; length?: number }
interface Page { session: Record<string, any>; total: number; next_offset: number | null; events: Entry[] }

/** The API returns at most this much of one text. */
const FULL = 50_000;
/** An API before 2.22.0 cuts the texts and does not say so. Its lengths count characters, of which some take two units here. */
export const isCut = (e: Entry) => e.length === undefined || e.text.length < Math.min(e.length, FULL);

/** The name and the tags of a session are stored as events of it. They are no work in it, so they are shown above it. */
export function withoutTags<E extends { uuid?: string; tool: string | null; text: string }>(events: E[]): { work: E[]; tags: string[] } {
	const isTag = (e: E) => e.tool === "session_tag" && !!e.uuid?.startsWith("tag:"), isName = (e: E) => e.tool === "session_name" && !!e.uuid?.startsWith("title:");
	return { work: events.filter((e) => !isTag(e) && !isName(e)), tags: events.filter(isTag).map((e) => `#${e.text}`).sort() };
}

/** A fence longer than any run of backticks in the text, so that the text cannot end it. */
export function fenced(text: string): string {
	const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}\n${text}\n${fence}`;
}

const minute = (ts: string) => ts.slice(0, 16).replace("T", " ");
const TITLES: Record<string, string> = { prompt: "Prompt", reply: "Reply" };

export function render(session: Record<string, any>, events: Entry[]): string {
	const title = String(session.first_prompt ?? session.session_id).replace(/\s+/g, " ").trim();
	const { work, tags } = withoutTags(events);
	return [`# ${title.length > 80 ? `${title.slice(0, 80)}…` : title}`, "",
		`- Project: ${session.project}`, `- Machine: ${session.machine}${session.client ? ` (${session.client})` : ""}`,
		`- Time: ${minute(session.first_ts)} to ${minute(session.last_ts)} UTC`, `- Session: ${session.session_id}`, ...(tags.length > 0 ? [`- Tags: ${tags.join(" ")}`] : []),
		...work.flatMap((e) => ["", `## ${TITLES[e.kind] ?? `Tool: ${e.tool ?? "unknown"}`}, ${minute(e.ts)}`, "", e.kind === "tool" ? fenced(e.text) : e.text.trim()])].join("\n");
}

/** With `changed`, only the calls that edit a file with this name, or any file with `*`. An API before 2.135.0 passes over it and sends every call, so check them still. */
export async function transcript(config: ClientConfig, id: string, kind?: string, write: typeof render = render, changed?: string): Promise<{ data: unknown; text: string }> {
	const events: Entry[] = [];
	let session: Record<string, any> = {};
	for (let offset: number | null = 0; offset !== null;) {
		const query = new URLSearchParams({ id, full: "true", limit: "200", offset: String(offset), ...(kind ? { kind } : {}), ...(changed ? { changed } : {}) });
		const page: Page = await api(config, `/x/session?${query}`, { timeoutMs: 60_000 });
		if (page.events.some(isCut)) throw new OldMemoryError();
		session = page.session;
		id = page.session.session_id; // the start of an id could fit a second session by the next page
		events.push(...page.events);
		offset = page.next_offset;
	}
	return { data: { session, events }, text: write(session, events) };
}
