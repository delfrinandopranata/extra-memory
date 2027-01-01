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

const NUMBERS = ["input", "output", "cache_read", "cache_write"] as const;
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

interface Spent { inputTokens?: unknown; outputTokens?: unknown; cachedReadTokens?: unknown; cacheCreationTokens?: unknown; cacheReadTokens?: unknown; cacheWriteTokens?: unknown }
/** The input of Copilot CLI and Grok Build holds what the cache gave and took. */
const spent = (u: Spent) => {
	const cache_read = number(u.cacheReadTokens ?? u.cachedReadTokens), cache_write = number(u.cacheWriteTokens ?? u.cacheCreationTokens);
	return { input: Math.max(0, number(u.inputTokens) - cache_read - cache_write), output: number(u.outputTokens), cache_read, cache_write };
};

/** Grok Build says at the end of each turn what every model took. A subagent has a file of its own. */
export function grokTokens(raw: string, session: string): TokenCount[] {
	if (!raw.includes('"turn_completed"')) return [];
	const { params } = JSON.parse(raw) as { params?: { update?: { sessionUpdate?: string; usage?: { modelUsage?: Record<string, Spent> } }; _meta?: { eventId?: string; agentTimestampMs?: number } } };
	const { eventId, agentTimestampMs: at } = params?._meta ?? {}, { sessionUpdate, usage } = params?.update ?? {};
	if (sessionUpdate !== "turn_completed" || !eventId || typeof at !== "number") return [];
	return Object.entries(usage?.modelUsage ?? {}).flatMap(([model, used]) => some({ uuid: `grok-build:${eventId}:${at}:${model}`, session_id: session, ts: new Date(at).toISOString(), model: named(model), ...spent(used) }) ?? []);
}

/** Kimi Code writes one line for each request, without an id. A fork copies the lines with their times. */
export function kimiTokens(raw: string, session: string): TokenCount | null {
	if (!raw.includes('"usage.record"')) return null;
	const { type, agentId, model, usage, time } = JSON.parse(raw) as { type?: string; agentId?: string; model?: unknown; usage?: Record<string, unknown>; time?: number };
	if (type !== "usage.record" || !usage || typeof time !== "number") return null;
	const input = number(usage.inputOther), output = number(usage.output), cache_read = number(usage.inputCacheRead);
	return some({ uuid: `kimi:${time}:${agentId}:${input}:${output}:${cache_read}`, session_id: session, ts: new Date(time).toISOString(), model: named(model), input, output, cache_read, cache_write: number(usage.inputCacheCreation) });
}

/** Factory droid keeps only what each model took in the whole session, in a file beside the session's. So a model has one count, which grows. */
export function droidTokens(settings: string, file: string, session: string, at: number): TokenCount[] {
	const { tokenUsage } = JSON.parse(settings) as { tokenUsage?: { byModel?: Record<string, Record<string, unknown>> } };
	return Object.entries(tokenUsage?.byModel ?? {}).flatMap(([model, used]) => some({ uuid: `droid:${file}:${model}`, session_id: session, ts: new Date(at).toISOString(), model: named(model),
		input: number(used.inputTokens), output: number(used.outputTokens), cache_read: number(used.cacheReadTokens), cache_write: number(used.cacheCreationTokens) }) ?? []);
}

/** Letta Code writes as Pi does, but a fork gives the lines new ids and keeps their times. */
export function lettaTokens(raw: string, meta: { session: string; agent: string }): TokenCount | null {
	const count = piTokens(raw, { session: meta.session, client: "letta" });
	return count && { ...count, uuid: `letta:${meta.agent}:${Date.parse(count.ts)}` };
}

/** The OpenHands CLI keeps what a conversation took, for each use of a model. Those of its subagents are in it too. The model is named as provider/model, and the input holds what the cache gave and took. */
export function openhandsTokens(state: string, session: string, at: number): TokenCount[] {
	const { stats } = JSON.parse(state) as { stats?: { usage_to_metrics?: Record<string, { model_name?: unknown; accumulated_token_usage?: Record<string, unknown> | null }> } };
	return Object.entries(stats?.usage_to_metrics ?? {}).flatMap(([use, { model_name, accumulated_token_usage: used }]) => {
		const cache_read = number(used?.cache_read_tokens), cache_write = number(used?.cache_write_tokens);
		return some({ uuid: `openhands:${session}:${use}`, session_id: session, ts: new Date(at).toISOString(), model: named(named(model_name)?.split("/").at(-1)),
			input: Math.max(0, number(used?.prompt_tokens) - cache_read - cache_write), output: number(used?.completion_tokens), cache_read, cache_write }) ?? [];
	});
}

/** Mistral Vibe keeps only what the whole session took, and its last model. The input holds what the cache gave. */
export function vibeTokens(meta: string, file: string, session: string, at: number): TokenCount | null {
	const { token_usage: used, config } = JSON.parse(meta) as { token_usage?: Record<string, unknown>; config?: { model_name?: unknown } };
	const input = number(used?.input_tokens), cache_read = Math.min(number(used?.cached_input_tokens), input);
	return some({ uuid: `vibe:${file}`, session_id: session, ts: new Date(at).toISOString(), model: named(config?.model_name), input: input - cache_read, output: number(used?.output_tokens), cache_read, cache_write: 0 });
}

type Sums = Record<string, ReturnType<typeof spent>>;
/** Copilot CLI says what every model took when it ends, each time for the whole session. `before` is what it said last, and `sums` what it says now. */
export function copilotTokens(raw: string, session: string, before: string | null): { counts: TokenCount[]; sums: string | null } {
	if (!raw.includes('"session.shutdown"')) return { counts: [], sums: before };
	const { type, id, timestamp, data } = JSON.parse(raw) as { type?: string; id?: string; timestamp?: string; data?: { modelMetrics?: Record<string, { usage?: Spent }> } };
	if (type !== "session.shutdown" || !id || !timestamp || !data?.modelMetrics) return { counts: [], sums: before };
	const last = JSON.parse(before ?? "{}") as Sums, now: Sums = { ...last }, counts: TokenCount[] = [];
	for (const [model, { usage }] of Object.entries(data.modelMetrics)) {
		const sum = spent(usage ?? {}), old = last[model];
		now[model] = sum;
		// Lower than before: it began to count again.
		const add = old && NUMBERS.every((n) => sum[n] >= old[n]) ? Object.fromEntries(NUMBERS.map((n) => [n, sum[n] - old[n]])) as typeof sum : sum;
		const count = some({ uuid: `copilot:${id}:${model}`, session_id: session, ts: timestamp, model: named(model), ...add });
		if (count) counts.push(count);
	}
	return { counts, sums: JSON.stringify(now) };
}

/** Kept by an event, as the API stores the counts of its session with it. */
export type EventCount = Omit<TokenCount, "session_id">;
const part = (count: EventCount): EventCount | null => some({ ...count, session_id: "" }) && count;

/** One answer in the files or hooks of a tool that hands over whole messages. `at` is its time in milliseconds. */
export interface Answer { id: string; at: number; model: unknown }
const counted = ({ id, at, model }: Answer, numbers: Pick<TokenCount, "input" | "output" | "cache_read" | "cache_write">): EventCount | null =>
	(Number.isFinite(at) ? part({ uuid: id.slice(0, 300), ts: new Date(at).toISOString(), model: named(model)?.slice(0, 200) ?? null, ...numbers }) : null);

/** opencode and Kilo Code. The output leaves out the thinking. */
export function opencodeCount(answer: Answer, tokens: unknown): EventCount | null {
	const { input, output, reasoning, cache } = (tokens ?? {}) as { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown; write?: unknown } };
	return counted(answer, { input: number(input), output: number(output) + number(reasoning), cache_read: number(cache?.read), cache_write: number(cache?.write) });
}

/** Gemini CLI. The input holds what the cache gave, and the output leaves out the thinking. */
export function geminiCount(answer: Answer, tokens: unknown): EventCount | null {
	const { input, output, cached, thoughts, tool } = (tokens ?? {}) as Record<string, unknown>, cache_read = Math.min(number(cached), number(input));
	return counted(answer, { input: number(input) - cache_read + number(tool), output: number(output) + number(thoughts), cache_read, cache_write: 0 });
}

/** Cline. The input holds what the cache gave and took. */
export function clineCount(answer: Answer, metrics: unknown): EventCount | null {
	const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = (metrics ?? {}) as Record<string, unknown>, cache_read = number(cacheReadTokens), cache_write = number(cacheWriteTokens);
	return counted(answer, { input: Math.max(0, number(inputTokens) - cache_read - cache_write), output: number(outputTokens), cache_read, cache_write });
}

/** Mastra Code keeps only what a whole chat took, and its last model as provider/model. The input holds what the cache gave and took. */
export function mastracodeCount(answer: Answer, usage: unknown): EventCount | null {
	const { promptTokens, completionTokens, cachedInputTokens, cacheCreationInputTokens } = (usage ?? {}) as Record<string, unknown>, cache_read = number(cachedInputTokens), cache_write = number(cacheCreationInputTokens);
	return counted({ ...answer, model: named(answer.model)?.split("/").at(-1) }, { input: Math.max(0, number(promptTokens) - cache_read - cache_write), output: number(completionTokens), cache_read, cache_write });
}

/** gptme. */
export function gptmeCount(answer: Answer, usage: unknown): EventCount | null {
	const { input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens } = (usage ?? {}) as Record<string, unknown>;
	return counted(answer, { input: number(input_tokens), output: number(output_tokens), cache_read: number(cache_read_tokens), cache_write: number(cache_creation_tokens) });
}

/** Deep Agents Code, in the form of LangChain. The input holds what the cache gave and took. */
export function langchainCount(answer: Answer, usage: unknown): EventCount | null {
	const { input_tokens, output_tokens, input_token_details: details } = (usage ?? {}) as { input_tokens?: unknown; output_tokens?: unknown; input_token_details?: { cache_read?: unknown; cache_creation?: unknown } };
	const cache_read = number(details?.cache_read), cache_write = number(details?.cache_creation);
	return counted(answer, { input: Math.max(0, number(input_tokens) - cache_read - cache_write), output: number(output_tokens), cache_read, cache_write });
}

/** OpenClaw, which is built on Pi, and Hermes Agent. */
export function openclawCount(answer: Answer, usage: unknown): EventCount | null {
	const { input, output, cacheRead, cacheWrite } = (usage ?? {}) as Record<string, unknown>;
	return counted(answer, { input: number(input), output: number(output), cache_read: number(cacheRead), cache_write: number(cacheWrite) });
}

/** Gives each count to the newest event so far. An answer without one, such as a summary, waits for the next. */
export function countsFor(events: { tokens?: EventCount[] }[]): (count: EventCount | null) => void {
	let waiting: EventCount[] = [];
	return (count) => {
		if (count) waiting.push(count);
		const last = events.at(-1);
		if (last && waiting.length > 0) { last.tokens = [...(last.tokens ?? []), ...waiting]; waiting = []; }
	};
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
