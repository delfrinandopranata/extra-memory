/** What every reader produces: one event per prompt, reply or tool call. */
import { validEvent } from "../server/event";
import { api, type ClientConfig } from "./common";

export { MACHINE } from "./common";

export const MAX_REPLY = 8000;
export const MAX_TOOL = 1500;
export const MAX_PROMPT = 20000;

export interface XmEvent {
	uuid: string; session_id: string; ts: string; kind: "prompt" | "reply" | "tool";
	tool: string | null; text: string; project: string; cwd: string | null; machine: string; account?: string | null;
	/** The AI tool that ran the session, such as claude-code, codex, copilot, gemini, kimi, pi, qwen or zed. */
	client?: string | null;
}

const BATCH = 1000;

/** Sends events in batches that the API accepts. Returns how many were sent: an event that the API would refuse is left out, or it would block all others for good. */
export async function sendEvents(config: ClientConfig, events: XmEvent[], own: boolean): Promise<number> {
	const valid = events.filter(validEvent);
	if (valid.length < events.length) console.error(`left out ${events.length - valid.length} events that are not valid`);
	for (let i = 0; i < valid.length; i += BATCH) await api(config, "/x/ingest", { body: { events: valid.slice(i, i + BATCH), own }, timeoutMs: 120_000 });
	return valid.length;
}

/** Cuts to n UTF-16 units without leaving half an emoji (Postgres rejects a lone surrogate). */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "")}…` : s);
