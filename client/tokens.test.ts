import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestFile } from "./ingest";
import type { TokenCount } from "../server/event";
import { claudeTokens, codexTokens, sendTokens } from "./tokens";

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
