import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isVibeSession, vibeChanged, vibeEvent, vibeEvents, vibeSessions } from "./vibe";

const META = { session: "s1", cwd: "/home/me/shop/api", subagent: false };
const time = Date.parse("2026-01-01T00:00:00Z");
const message = (id: string, role: string, text: string, more = {}) => ({ id, type: "message", role, createdAt: time, updatedAt: time, generationStatus: "completed", content: [{ type: "text", text }], ...more });
const effect = (id: string, toolName: string, input: object, more = {}) => ({ id, type: "effect", createdAt: time, updatedAt: time, generationStatus: "completed", detail: { toolName, input }, ...more });

let root: string;
beforeAll(async () => { root = join(await mkdtemp(join(tmpdir(), "xm-vibe-")), "unified"); });
afterAll(() => rm(join(root, ".."), { recursive: true }));

/** A session as Vibe stores it: a snapshot with its history in chunks, and a journal of changes. */
async function session(id: string, history: object[][], journal: object[][] = [], { main = id, gzip = false } = {}) {
	const dir = join(root, id), put = (path: string, value: unknown) => Bun.write(join(dir, path), JSON.stringify(value));
	await put("CURRENT", { generation: "0007" });
	await put("generations/0007/manifest.json", { projection_state: { chunks: history.map((_, i) => `c${i}`) }, recovery_journal_segment: { path: "journal/0008.jsonl" } });
	await put("generations/0007/projection-state.json", { snapshot: { session: { id, rootSessionId: main } } });
	for (const [i, part] of history.entries()) await Bun.write(join(dir, `chunks/c${i}.json${gzip ? ".gz" : ""}`), gzip ? Bun.gzipSync(JSON.stringify(part)) : JSON.stringify(part));
	await Bun.write(join(dir, "journal/0008.jsonl"), `${journal.map((delta) => JSON.stringify({ type: "projection_delta", payload: { delta } })).join("\n")}\n{"type":"proj`);
	if (main === id) await put("meta.json", { environment: { working_directory: META.cwd } });
	return dir;
}

test("prompts, replies and tool calls become events", () => {
	expect(vibeEvent(message("m1", "user", "fix it"), META)).toMatchObject([{ uuid: "vibe:m1", session_id: "s1", ts: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "fix it", project: "shop", client: "vibe" }]);
	expect(vibeEvent(message("a1", "assistant", "Done.", { outcome: { type: "committed" } }), META)).toMatchObject([{ kind: "reply", text: "Done." }]);
	expect(vibeEvent(effect("e1", "file_system.write_file", { path: "a.txt" }), META)).toMatchObject([{ kind: "tool", tool: "write_file", text: '{"path":"a.txt"}' }]);
	expect(vibeEvent(effect("e2", "process.start", { command: "make" }), META)).toMatchObject([{ tool: "process.start" }]);
});
test("what is not finished, was discarded or was not said is left out", () => {
	expect(vibeEvent(message("a1", "assistant", "Do", { generationStatus: "in_progress" }), META)).toEqual([]);
	expect(vibeEvent(message("a1", "assistant", "No", { outcome: { type: "discarded", cause: "retry" } }), META)).toEqual([]);
	for (const type of ["notice", "reasoning", "agent_result"]) expect(vibeEvent({ ...message("n1", "user", "x"), type }, META)).toEqual([]);
	expect(vibeEvent(message("c1", "context", "x"), META)).toEqual([]);
	for (const type of ["vibe.subscription_event", "vibe.scheduled_loop"]) expect(vibeEvent(message("w1", "user", "x", { userDisplayContent: { content: [{ type }] } }), META)).toEqual([]);
});
test("a skill is stored as it was typed", () => {
	const typed = message("m1", "user", "", { content: [{ type: "text", text: "/tidy it" }, { type: "text", text: "<skill_content>…" }], userDisplayContent: { content: [{ type: "vibe.skill_invocation", name: "tidy" }] } });
	expect(vibeEvent(typed, META)).toMatchObject([{ kind: "prompt", text: "/tidy it" }]);
});
test("a session is its snapshot, plain or packed, with the changes of its journal", async () => {
	const later = message("a2", "assistant", "Changed.", { updatedAt: time + 5000 });
	for (const gzip of [false, true]) {
		const dir = await session("s1", [[message("m1", "user", "one")], [message("a1", "assistant", "gone"), message("a2", "assistant", "old")]],
			[[{ op: "set_envelope", state: {} }, { op: "remove_entry", id: "a1" }], [{ op: "replace_entry", id: "a2", entry: later }, { op: "append_entry", entry: message("m2", "user", "two") }]], { gzip });
		const { events, newest } = await vibeEvents(dir);
		expect(events.map((e) => [e.kind, e.text, e.cwd])).toEqual([["prompt", "one", META.cwd], ["reply", "Changed.", META.cwd], ["prompt", "two", META.cwd]]);
		expect(newest).toBe(time + 5000);
		expect((await vibeEvents(dir, time + 1)).events.map((e) => e.text)).toEqual(["Changed."]);
		await rm(dir, { recursive: true });
	}
	const dir = await session("s1", [[message("m1", "user", "one")]], [[{ op: "set_history_entries", entries: [message("m9", "user", "nine")] }]]);
	expect((await vibeEvents(dir)).events.map((e) => e.text)).toEqual(["nine"]);
});
test("a subagent belongs to the session that started it", async () => {
	await session("s1", [[message("m1", "user", "one")]]);
	const dir = await session("child-1", [[message("t1", "user", "look"), message("t2", "assistant", "found")]], [], { main: "s1" });
	expect((await vibeEvents(dir)).events).toMatchObject([{ session_id: "s1", cwd: META.cwd, kind: "tool", tool: "subagent", text: "look" }, { tool: "subagent", text: "found" }]);
});
test("finds the sessions that changed, and says so when it can't read one", async () => {
	const dir = await session("s1", [[]]), changed = (await vibeChanged(dir))!;
	const found = async (since: number) => { const all: string[] = []; for await (const s of vibeSessions(since, root)) all.push(s); return all; };
	expect(await found(0)).toContain(dir);
	expect(await found(changed + 60_000)).toEqual([]);
	expect(await vibeChanged(join(root, "none"))).toBeNull();
	expect([dir, "/h/.codex/sessions/a.jsonl", join(dir, "journal", "0008.jsonl")].map(isVibeSession)).toEqual([true, false, false]);
	await Bun.write(join(dir, "CURRENT"), '{"layout":"log"}');
	expect(vibeEvents(dir)).rejects.toThrow("not known yet");
});
