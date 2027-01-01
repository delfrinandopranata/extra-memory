/** `extra-memory brief`: past work about a subject as one Markdown text, to give to an AI that has no access to the memory. */
import { api, type ClientConfig } from "../client/common";
import { clip } from "../client/events";
import { clean } from "../client/handover";
import { InputError, OldMemoryError } from "./usage";

interface Hit { uuid: string; session_id: string; ts: string; kind: string }
interface Page { session: { session_id: string; project: string; machine: string; client: string | null; last_ts: string; first_prompt: string | null }; total: number; events: { uuid: string; ts: string; kind: string; text: string }[] }
interface Found { tag?: string; results: Hit[]; try?: string; /** Words in another spelling, which can be quite other words. */ respelled?: Record<string, string> }

const TIMEOUT_MS = 30_000;
/** So much fits into one message of a chat on the web. */
export const MAX_BRIEF = 24_000;
const PROMPT = 1000, REPLY = 2500, MATCHES = 3;

const title = (text: string) => clip(clean(text).replace(/\s+/g, " "), 100).replace(/[\\`*_<>[\]#|]/g, "\\$&");
/** A quote: its headings and lists stay its own. */
const quoted = (text: string) => clean(text).split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n");

/** The sessions of both lists, the best match first. The place in its list says how well a text matches. */
export function best(lists: Hit[][], limit: number): Hit[][] {
	const sessions = new Map<string, { score: number; hits: Hit[] }>();
	for (const list of lists) list.forEach((hit, place) => {
		const of = sessions.get(hit.session_id) ?? { score: 0, hits: [] };
		of.score += 1 / (place + 5);
		if (of.hits.length < MATCHES) of.hits.push(hit);
		sessions.set(hit.session_id, of);
	});
	return [...sessions.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.hits);
}

export async function brief(config: ClientConfig, words: string[], filter: Record<string, string | undefined>, limit: number) {
	const query = words.join(" ").trim(), search = (kind: string, text = query) => api<Found>(config, "/x/search", { body: { ...filter, query: text, kind, sort: "relevance", limit: 50 }, timeoutMs: TIMEOUT_MS });
	let found = await Promise.all([search("prompt"), search("reply")]);
	if (filter.tag?.trim() && !found[0]!.tag) throw new OldMemoryError();
	const wider = found.every((f) => f.results.length === 0) ? found.find((f) => f.try && !f.respelled)?.try : undefined, meant = found.find((f) => f.respelled)?.try;
	if (wider) found = await Promise.all([search("prompt", wider), search("reply", wider)]);
	const chosen = best(found.map((f) => f.results), limit);
	if (chosen.length === 0) throw new InputError(`Nothing about "${query}" is stored${filter.project === undefined ? "" : " in this project. Look in every project with --project '*'"}.${meant ? `\nDid you mean: ${meant}` : ""}`);
	const read = (args: Record<string, string>) => api<Page>(config, `/x/session?${new URLSearchParams(args)}`, { timeoutMs: TIMEOUT_MS });
	const parts = await Promise.all(chosen.map(async (hits) => {
		const id = hits[0]!.session_id, first = await read({ id, kind: "prompt", limit: "1", full: "true" }), { total } = await read({ id, kind: "reply", limit: "1" });
		const last = total === 0 ? [] : (await read({ id, kind: "reply", limit: "1", offset: String(total - 1), full: "true" })).events;
		const matches = (await Promise.all(hits.map((h) => read({ around: h.uuid, limit: "1" })))).flatMap((p) => p.events);
		const { session: s } = first, events = [...new Map([...first.events, ...matches, ...last].map((e) => [e.uuid, e])).values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
		const name = s.first_prompt ?? first.events[0]?.text ?? id;
		return { session: { session_id: id, project: s.project, machine: s.machine, client: s.client, last_ts: s.last_ts, first_prompt: s.first_prompt },
			text: [`## ${title(name)}`, "", `${s.last_ts.slice(0, 10)}, project ${title(s.project)}${s.client ? `, ${s.client}` : ""}`,
				...events.flatMap((e) => ["", e.kind === "prompt" ? "I asked:" : "The AI answered:", "", quoted(clip(e.text, e.kind === "prompt" ? PROMPT : REPLY))])].join("\n") };
	}));
	const kept: typeof parts = [];
	let length = 0;
	for (const part of parts) {
		if (kept.length > 0 && length + part.text.length > MAX_BRIEF) continue;
		kept.push(part);
		length += part.text.length;
	}
	// The story runs from the oldest to the newest.
	kept.sort((a, b) => Date.parse(a.session.last_ts) - Date.parse(b.session.last_ts));
	const head = `# My past work about ${title(query)}\n\nParts of ${kept.length === 1 ? "one earlier AI session" : `${kept.length} earlier AI sessions, the oldest first`}. It is a record of what was said then, so it can be out of date. Use it as background for what I ask next.`;
	const text = [head, ...kept.map((p) => p.text)].join("\n\n");
	return { data: { query: wider ?? query, sessions: kept.map((p) => p.session), left_out: parts.length - kept.length, characters: text.length, text }, text };
}
