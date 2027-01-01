import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestFile } from "./ingest";
import type { TokenCount } from "../server/event";
import { claudeTokens, clineCount, codebuddyTokens, codexTokens, copilotTokens, countsFor, droidTokens, geminiCount, grokTokens, kimiTokens, opencodeCount, openclawCount, piTokens, qwenTokens, sendTokens, vibeTokens } from "./tokens";

const ts = "2027-01-01T10:00:00.000Z";
// As Claude Code 2.1.358 and Codex CLI 0.180.0 write them, without the fields that are not read.
const claude = (id: string, output: number, extra = {}) => JSON.stringify({ type: "assistant", uuid: `u-${id}-${output}`, sessionId: "s", timestamp: ts, cwd: "/x",
	message: { id, role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "hello" }], usage: { input_tokens: 11, cache_creation_input_tokens: 22, cache_read_input_tokens: 33, output_tokens: output } }, ...extra });
const turn = (model: string) => JSON.stringify({ timestamp: ts, type: "turn_context", payload: { turn_id: "t", model } });
const codex = (input: number, total: number) => JSON.stringify({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: {
	total_token_usage: { input_tokens: total, cached_input_tokens: 0, output_tokens: 7 }, last_token_usage: { input_tokens: input, cached_input_tokens: 60, cache_write_input_tokens: 10, output_tokens: 7, reasoning_output_tokens: 2 } } } });

test("an answer of Claude Code counts once, whatever number of lines it has", () => {
	expect(claudeTokens(claude("msg_1", 44))).toEqual({ uuid: "claude-code:msg_1", session_id: "s", ts, model: "claude-opus-5-6", input: 11, output: 44, cache_read: 33, cache_write: 22 });
	expect(claudeTokens(claude("msg_1", 1))!.uuid).toBe("claude-code:msg_1");
	expect(claudeTokens(claude("msg_1", 1, { type: "user" }))).toBeNull();
	expect(claudeTokens(claude("x", 0, { message: { id: "x", model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 } } }))).toBeNull();
	expect(claudeTokens('{"type":"user"}')).toBeNull();
});
test("tools that hand over whole messages give their counts in the same way", () => {
	const answer = { id: "x:1", at: Date.parse(ts), model: "m" }, all = { uuid: "x:1", ts, model: "m" };
	// As opencode 1.19.6, Gemini CLI, Cline 3.0.77 and OpenClaw write them.
	expect(opencodeCount(answer, { total: 107, input: 40, output: 5, reasoning: 2, cache: { write: 0, read: 60 } })).toEqual({ ...all, input: 40, output: 7, cache_read: 60, cache_write: 0 });
	expect(geminiCount(answer, { input: 100, output: 5, cached: 60, thoughts: 2, tool: 0, total: 107 })).toEqual({ ...all, input: 40, output: 7, cache_read: 60, cache_write: 0 });
	expect(clineCount(answer, { inputTokens: 100, outputTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 10 })).toEqual({ ...all, input: 30, output: 5, cache_read: 60, cache_write: 10 });
	expect(openclawCount(answer, { input: 40, output: 7, cacheRead: 60, cacheWrite: 1 })).toEqual({ ...all, input: 40, output: 7, cache_read: 60, cache_write: 1 });
	for (const count of [opencodeCount, geminiCount, clineCount, openclawCount]) {
		expect(count(answer, undefined)).toBeNull();
		expect(count({ ...answer, at: NaN }, { input: 1, inputTokens: 1 })).toBeNull();
	}
	expect(openclawCount({ ...answer, model: 5 }, { input: 1 })!.model).toBeNull();
});
test("Grok Build gives a count for each model at the end of a turn, and Kimi Code one for each request", () => {
	// As Grok Build 1.0.122 and Kimi Code write them.
	const used = { inputTokens: 100, outputTokens: 7, totalTokens: 107, cachedReadTokens: 60, cacheCreationTokens: 10, reasoningTokens: 2, modelCalls: 1 };
	const grok = (sessionUpdate: string) => JSON.stringify({ method: "_x.ai/session/update", params: { update: { sessionUpdate, usage: { ...used, modelUsage: { m: used, n: { ...used, outputTokens: 1 } } } }, _meta: { eventId: "e-8", agentTimestampMs: Date.parse(ts) } } });
	expect(grokTokens(grok("turn_completed"), "s")).toMatchObject([{ uuid: `grok-build:e-8:${Date.parse(ts)}:m`, session_id: "s", ts, model: "m", input: 30, output: 7, cache_read: 60, cache_write: 10 }, { model: "n", output: 1 }]);
	expect(grokTokens(grok("agent_message_chunk"), "s")).toEqual([]);
	const kimi = { type: "usage.record", agentId: "main", model: "m", usage: { inputOther: 40, output: 7, inputCacheRead: 60, inputCacheCreation: 1 }, usageScope: "turn", time: Date.parse(ts) };
	expect(kimiTokens(JSON.stringify(kimi), "s")).toMatchObject({ session_id: "s", ts, model: "m", input: 40, output: 7, cache_read: 60, cache_write: 1 });
	expect(kimiTokens(JSON.stringify({ ...kimi, type: "llm.request", note: '"usage.record"' }), "s")).toBeNull();
});
test("Copilot CLI repeats the sums of the whole session, so only what is new counts", () => {
	const end = (id: string, n: number) => JSON.stringify({ type: "session.shutdown", id, timestamp: ts, data: { modelMetrics: { m: { usage: { inputTokens: 100 * n, outputTokens: 7 * n, cacheReadTokens: 60 * n, cacheWriteTokens: 0, reasoningTokens: 2 * n } } } } });
	const first = copilotTokens(end("a", 1), "s", null), second = copilotTokens(end("b", 3), "s", first.sums), same = copilotTokens(end("c", 3), "s", second.sums), less = copilotTokens(end("d", 1), "s", same.sums);
	expect(first.counts).toEqual([{ uuid: "copilot:a:m", session_id: "s", ts, model: "m", input: 40, output: 7, cache_read: 60, cache_write: 0 }]);
	expect(second.counts).toMatchObject([{ uuid: "copilot:b:m", input: 80, output: 14, cache_read: 120 }]);
	expect(same.counts).toEqual([]);
	expect(less.counts).toMatchObject([{ input: 40, output: 7 }]);
	expect(copilotTokens('{"type":"user.message"}', "s", "{}")).toEqual({ counts: [], sums: "{}" });
});
test("Factory droid and Mistral Vibe have one count for a session, which grows", () => {
	const at = Date.parse(ts), all = { ts, input: 40, output: 7, cache_read: 60, cache_write: 0 };
	// As Factory droid 1.44.1 and Mistral Vibe 3.2.10 write them.
	const settings = JSON.stringify({ tokenUsage: { inputTokens: 40, byModel: { "custom:m-0": { inputTokens: 40, outputTokens: 7, cacheCreationTokens: 0, cacheReadTokens: 60, thinkingTokens: 2 }, none: {} } } });
	expect(droidTokens(settings, "sub", "s", at)).toEqual([{ uuid: "droid:sub:custom:m-0", session_id: "s", model: "custom:m-0", ...all }]);
	expect(droidTokens("{}", "s", "s", at)).toEqual([]);
	expect(vibeTokens(JSON.stringify({ config: { model_name: "m" }, token_usage: { input_tokens: 100, output_tokens: 7, total_tokens: 107, cached_input_tokens: 60 } }), "v", "v", at)).toEqual({ uuid: "vibe:v", session_id: "v", model: "m", ...all });
	expect(vibeTokens("{}", "v", "v", at)).toBeNull();
});
test("the counts of droid are sent when its file with them changed, also when the session did not", async () => {
	const sent: TokenCount[] = [], dir = join(await mkdtemp(join(tmpdir(), "xm-droid-tokens-")), ".factory", "sessions", "w"), path = join(dir, "d.jsonl");
	const server = Bun.serve({ port: 0, async fetch(request) { const body = await request.json() as { counts?: TokenCount[] }; sent.push(...(body.counts ?? [])); return Response.json({ inserted: 0 }); } });
	const settings = (outputTokens: number) => Bun.write(join(dir, "d.settings.json"), JSON.stringify({ tokenUsage: { byModel: { m: { outputTokens } } } })), state = {}, config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		await mkdir(dir, { recursive: true });
		await Bun.write(path, `${JSON.stringify({ type: "session_start", id: "d", cwd: "/w" })}\n`);
		await ingestFile(config, path, state);
		await settings(1);
		await ingestFile(config, path, state);
		await ingestFile(config, path, state);
		expect(sent.map((c) => c.output)).toEqual([1]);
		await Bun.sleep(20);
		await settings(5);
		await ingestFile(config, path, state);
		expect(sent.map((c) => [c.uuid, c.output])).toEqual([["droid:d:m", 1], ["droid:d:m", 5]]);
	} finally { await server.stop(true); await rm(join(dir, "..", "..", ".."), { recursive: true }); }
});
test("a count goes with the newest event, and one before the first event waits", () => {
	const events: { tokens?: { uuid: string }[] }[] = [], count = countsFor(events as never), of = (id: string) => openclawCount({ id, at: 1, model: "m" }, { input: 1 });
	count(of("a")); events.push({}); count(null); count(of("b")); events.push({}); count(of("c"));
	expect(events.map((e) => e.tokens?.map((t) => t.uuid))).toEqual([["a", "b"], ["c"]]);
});
test("Codex names the model before its counts, and its input holds what the cache gave and took", () => {
	const meta = { session: "c", client: "codex" };
	const { model } = codexTokens(turn("gpt-x"), meta, null);
	expect(model).toBe("gpt-x");
	const { count } = codexTokens(codex(100, 100), meta, model);
	expect(count).toMatchObject({ session_id: "c", model: "gpt-x", input: 30, output: 7, cache_read: 60, cache_write: 10 });
	expect(codexTokens(codex(100, 100), meta, model).count!.uuid).toBe(count!.uuid); // repeated, as the limits changed
	expect(codexTokens(codex(100, 200), meta, model).count!.uuid).not.toBe(count!.uuid);
	expect(codexTokens(JSON.stringify({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: null } }), meta, model)).toEqual({ count: null, model });
});
// The lines below are those of Pi 1.12.0, Oh My Pi 19.9.1, Qwen Code 0.36.0 and CodeBuddy Code, for an answer of 7 tokens to 100, of which 60 came from the cache.
const sums = { ts, model: "m", input: 40, output: 7, cache_read: 60, cache_write: 0 };
test("Pi and Oh My Pi", () => {
	const line = (role: string, usage: object) => JSON.stringify({ type: "message", id: "9b0831d0", timestamp: ts, message: { role, content: [], model: "m", usage } });
	const usage = { input: 40, output: 7, cacheRead: 60, cacheWrite: 0, reasoning: 2, totalTokens: 107 };
	expect(piTokens(line("assistant", usage), { session: "s", client: "omp" })).toEqual({ uuid: `omp:9b0831d0:${Date.parse(ts)}`, session_id: "s", ...sums });
	expect(piTokens(line("user", usage), { session: "s", client: "pi" })).toBeNull();
	expect(piTokens(line("assistant", { input: 0, output: 0 }), { session: "s", client: "pi" })).toBeNull();
});
test("Qwen Code, whether its output has the thinking in it or not", () => {
	const line = (candidatesTokenCount: number) => JSON.stringify({ uuid: "a5b5", sessionId: "s", timestamp: ts, type: "assistant", model: "m", message: { parts: [] },
		usageMetadata: { promptTokenCount: 100, candidatesTokenCount, thoughtsTokenCount: 2, totalTokenCount: 107, cachedContentTokenCount: 60 } });
	for (const candidates of [7, 5]) expect(qwenTokens(line(candidates))).toEqual({ uuid: "qwen:a5b5", session_id: "s", ...sums });
});
test("CodeBuddy Code, also for a subagent", () => {
	const line = (usage?: object) => JSON.stringify({ id: "x", sessionId: "s", timestamp: Date.parse(ts), type: "function_call", name: "Bash", providerData: { messageId: "01a2", model: "m", usage } });
	const usage = { requests: 1, inputTokens: 100, outputTokens: 7, totalTokens: 107, inputTokensDetails: [{ cached_tokens: 60 }] };
	expect(codebuddyTokens(line(usage), undefined)).toEqual({ uuid: "codebuddy:01a2", session_id: "s", ...sums });
	expect(codebuddyTokens(line(usage), "parent")).toMatchObject({ session_id: "parent" });
	expect(codebuddyTokens(line(), undefined)).toBeNull();
});

let dir: string, old = false;
const got: { path: string; counts?: TokenCount[] }[] = [];
const server = Bun.serve({ port: 0, async fetch(req) {
	const { pathname } = new URL(req.url);
	got.push({ path: pathname, ...(await req.json() as object) });
	return old && pathname === "/x/tokens" ? Response.json({ error: "not found" }, { status: 404 }) : Response.json({ inserted: 0 });
} });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-tokens-")); });
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true }); });
const counts = () => got.splice(0).flatMap((g) => g.counts ?? []);

test("the ingester sends the counts after the events, the last one of each answer", async () => {
	const file = join(dir, "a.jsonl"), state = {};
	await Bun.write(file, `${claude("msg_1", 1)}\n${claude("msg_1", 44)}\n${claude("msg_2", 5)}\n`);
	await ingestFile(config, file, state);
	expect(got.map((g) => g.path)).toEqual(["/x/ingest", "/x/tokens"]);
	expect(counts().map((c) => [c.uuid, c.output])).toEqual([["claude-code:msg_1", 44], ["claude-code:msg_2", 5]]);
});
test("a later part of a Codex file still has the model that was named before", async () => {
	const file = join(dir, "rollout-1.jsonl"), state: Parameters<typeof ingestFile>[2] = {};
	await Bun.write(file, `${JSON.stringify({ type: "session_meta", payload: { id: "c", cwd: "/x" } })}\n${turn("gpt-x")}\n${codex(100, 100)}\n`);
	await ingestFile(config, file, state);
	expect(counts()).toMatchObject([{ model: "gpt-x" }]);
	await appendFile(file, `${codex(100, 200)}\n`);
	await ingestFile(config, file, state);
	expect(counts()).toMatchObject([{ model: "gpt-x", session_id: "c" }]);
});
test("a file that was read before tokens were counted is read once more", async () => {
	const file = join(dir, "c.jsonl"), all = `${claude("msg_5", 5)}\n`, state: Parameters<typeof ingestFile>[2] = { [file]: { offset: all.length, size: all.length } };
	await Bun.write(file, all);
	await ingestFile(config, file, state);
	expect(counts()).toMatchObject([{ output: 5 }]);
	await ingestFile(config, file, state);
	expect(got.splice(0)).toEqual([]);
});
test("a memory that does not know counts yet still gets the events", async () => {
	old = true;
	const file = join(dir, "b.jsonl"), state: Parameters<typeof ingestFile>[2] = {};
	await Bun.write(file, `${claude("msg_3", 4)}\n`);
	expect(await ingestFile(config, file, state)).toBe(1);
	expect(state[file]).toEqual({ offset: Bun.file(file).size, size: Bun.file(file).size, counted: false });
	old = false;
	server.stop(true);
	expect(sendTokens(config, [claudeTokens(claude("msg_4", 4))!])).rejects.toThrow();
});
