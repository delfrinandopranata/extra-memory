/** What every reader produces: one event per prompt, reply or tool call. */
import type { EventCount } from "./tokens";
import { validEvent } from "../server/event";
import { EDIT_TOOLS } from "../server/file";
import { api, type ClientConfig } from "./common";

export { MACHINE } from "./common";

export const MAX_REPLY = 8000;
/** What an edit wrote is worth keeping: `changes` and `why` read it. Readers cut every call here, and `sendEvents` the other tools further. */
export const MAX_TOOL = 20000;
export const MAX_OTHER_TOOL = 1500;
export const MAX_PROMPT = 20000;

export interface XmEvent {
	uuid: string; session_id: string; ts: string; kind: "prompt" | "reply" | "tool";
	tool: string | null; text: string; project: string; cwd: string | null; machine: string; account?: string | null;
	/** The AI tool that ran the session, such as claude-code, codex, copilot, gemini, kimi, pi, qwen or zed. */
	client?: string | null;
	/** What the answers of the model took, stored with the session of the event. */
	tokens?: EventCount[];
}

const BATCH = 1000, BATCH_CHARS = 5_000_000;

/** As many events as one request may hold, by number and by size: the API takes 32 MB, and JSON can write one character as six. */
export function batches(events: XmEvent[]): XmEvent[][] {
	const out: XmEvent[][] = [];
	let size = Infinity;
	for (const e of events) {
		if (size + e.text.length > BATCH_CHARS || out.at(-1)!.length === BATCH) { out.push([]); size = 0; }
		out.at(-1)!.push(e);
		size += e.text.length;
	}
	return out;
}
const shortened = (e: XmEvent): XmEvent => (e.kind === "tool" && e.text.length > MAX_OTHER_TOOL + 1 && !EDIT_TOOLS.includes(String(e.tool).toLowerCase()) ? { ...e, text: clip(e.text, MAX_OTHER_TOOL) } : e);

/** Sends events in batches that the API accepts. Returns how many were sent: an event that the API would refuse is left out, or it would block all others for good. */
export async function sendEvents(config: ClientConfig, events: XmEvent[], own: boolean): Promise<number> {
	const valid = events.filter(validEvent);
	if (valid.length < events.length) console.error(`left out ${events.length - valid.length} events that are not valid`);
	for (const batch of batches(valid.map(shortened))) await api(config, "/x/ingest", { body: { events: batch, own }, timeoutMs: 120_000 });
	return valid.length;
}

/** Cuts to n UTF-16 units without leaving half an emoji (Postgres rejects a lone surrogate). */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "")}…` : s);
