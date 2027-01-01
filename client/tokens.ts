/** Reads how many tokens each answer of a model took, from the session files that say it, line by line. */
import type { TokenCount } from "../server/event";
import { api, type ClientConfig } from "./common";

/** What one line of a session file says about tokens. `model` is the one in use after this line, which Codex names only now and then. */
export interface Counted { count: TokenCount | null; model: string | null }

const number = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0);

interface ClaudeLine {
	type?: string; sessionId?: string; timestamp?: string;
	message?: { id?: string; model?: string; usage?: Record<string, unknown> };
}

/** An answer of Claude Code has one line for each of its parts, all with its id. The API keeps one count for it. */
export function claudeTokens(raw: string): TokenCount | null {
	if (!raw.includes('"usage"')) return null; // most lines
	const line = JSON.parse(raw) as ClaudeLine, { id, model, usage } = line.message ?? {};
	if (line.type !== "assistant" || !line.sessionId || !line.timestamp || !id || !usage) return null;
	const count = { uuid: `claude-code:${id}`, session_id: line.sessionId, ts: line.timestamp, model: model ?? null, input: number(usage.input_tokens), output: number(usage.output_tokens),
		cache_read: number(usage.cache_read_input_tokens), cache_write: number(usage.cache_creation_input_tokens) };
	return count.input + count.output + count.cache_read + count.cache_write > 0 ? count : null; // what Claude Code writes itself, such as an error, has none
}

interface CodexLine { timestamp?: string; type?: string; payload?: { type?: string; model?: unknown; info?: { last_token_usage?: Record<string, unknown>; total_token_usage?: Record<string, unknown> } | null } }

/** Codex repeats a count when only the limits of the account changed. The sum of the session is the same then, so it is part of the id. */
export function codexTokens(raw: string, meta: { session: string; client: string }, model: string | null): Counted {
	if (!raw.includes('"turn_context"') && !raw.includes('"token_count"')) return { count: null, model };
	const line = JSON.parse(raw) as CodexLine, { payload } = line;
	if (line.type === "turn_context") return { count: null, model: typeof payload?.model === "string" ? payload.model : model };
	const last = payload?.info?.last_token_usage, total = payload?.info?.total_token_usage;
	if (line.type !== "event_msg" || payload?.type !== "token_count" || !line.timestamp || !last || !total) return { count: null, model };
	// Here the input holds what the cache gave and took.
	const cached = number(last.cached_input_tokens), written = number(last.cache_write_input_tokens), input = Math.max(0, number(last.input_tokens) - cached - written);
	const count = { uuid: `${meta.client}:${meta.session}:${number(total.input_tokens)}:${number(total.output_tokens)}`, session_id: meta.session, ts: line.timestamp, model,
		input, output: number(last.output_tokens), cache_read: cached, cache_write: written };
	return { count: input + count.output + cached + written > 0 ? count : null, model };
}

const some = (count: TokenCount): TokenCount | null => (count.input + count.output + count.cache_read + count.cache_write > 0 ? count : null);
const named = (v: unknown) => (typeof v === "string" && v ? v : null);

/** Pi and Oh My Pi. A fork copies the lines with their ids and times, so it counts nothing twice. */
export function piTokens(raw: string, meta: { session: string; client: string }): TokenCount | null {
	if (!raw.includes('"usage"')) return null;
	const { type, id, timestamp, message } = JSON.parse(raw) as { type?: string; id?: string; timestamp?: string; message?: { role?: string; model?: unknown; usage?: Record<string, unknown> } };
	const at = Date.parse(timestamp ?? ""), usage = message?.usage;
	if (type !== "message" || message?.role !== "assistant" || !id || Number.isNaN(at) || !usage) return null;
	return some({ uuid: `${meta.client}:${id}:${at}`, session_id: meta.session, ts: new Date(at).toISOString(), model: named(message.model),
		input: number(usage.input), output: number(usage.output), cache_read: number(usage.cacheRead), cache_write: number(usage.cacheWrite) });
}

/** Qwen Code. Only some providers count the thinking in the output, so what is not the prompt is the output. */
export function qwenTokens(raw: string): TokenCount | null {
	if (!raw.includes('"usageMetadata"')) return null;
	const { uuid, sessionId, timestamp, type, model, usageMetadata: usage } = JSON.parse(raw) as { uuid?: string; sessionId?: string; timestamp?: string; type?: string; model?: unknown; usageMetadata?: Record<string, unknown> };
	if (type !== "assistant" || !uuid || !sessionId || !timestamp || !usage) return null;
	const prompt = number(usage.promptTokenCount), cached = Math.min(number(usage.cachedContentTokenCount), prompt);
	return some({ uuid: `qwen:${uuid}`, session_id: sessionId, ts: timestamp, model: named(model), input: prompt - cached, output: Math.max(number(usage.candidatesTokenCount), number(usage.totalTokenCount) - prompt), cache_read: cached, cache_write: 0 });
}

/** CodeBuddy Code: the last line of an answer has its count. A subagent's file is part of the session that started it. */
export function codebuddyTokens(raw: string, parent: string | undefined): TokenCount | null {
	if (!raw.includes('"usage"')) return null;
	const { sessionId, timestamp, providerData } = JSON.parse(raw) as { sessionId?: string; timestamp?: number; providerData?: { messageId?: string; model?: unknown; usage?: Record<string, unknown> } };
	const session = parent ?? sessionId, { messageId, model, usage } = providerData ?? {};
	if (!session || !timestamp || !messageId || !usage) return null;
	const details = usage.inputTokensDetails, cached = Math.min(number(Array.isArray(details) ? details.reduce((sum, d) => sum + number(d?.cached_tokens), 0) : 0), number(usage.inputTokens));
	return some({ uuid: `codebuddy:${messageId}`, session_id: session, ts: new Date(timestamp).toISOString(), model: named(model), input: number(usage.inputTokens) - cached, output: number(usage.outputTokens), cache_read: cached, cache_write: 0 });
}

const BATCH = 1000;

/** Sends counts, after the events of their sessions. False for a memory from before 2.165.0, which does not know them: that must not keep the rest from being stored. */
export async function sendTokens(config: ClientConfig, counts: TokenCount[]): Promise<boolean> {
	const last = [...new Map(counts.map((c) => [c.uuid, c])).values()];
	for (let i = 0; i < last.length; i += BATCH) {
		try { await api(config, "/x/tokens", { body: { counts: last.slice(i, i + BATCH) }, timeoutMs: 120_000 }); } catch (error) {
			if (/ 404: /.test(String(error))) return false;
			throw error;
		}
	}
	return true;
}
