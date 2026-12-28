import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eventsOf, ingestFile, parseIngestArgs, userText } from "./ingest";
import type { XmEvent } from "./events";

const line = (uuid: string, text: string) =>
	JSON.stringify({ type: "user", uuid, sessionId: "s", timestamp: "2026-01-01T00:00:00Z", cwd: "/home/me/proj/x", message: { content: text } });

describe("userText", () => {
	test("drops harness blocks and a bare /clear, keeps slash commands with arguments", () => {
		expect(userText("<system-reminder>x</system-reminder>hello")).toBe("hello");
		expect(userText("<system-reminder>x</system-reminder>")).toBeNull();
		expect(userText("<command-name>/clear</command-name>")).toBeNull();
		expect(userText("<command-name>/fix</command-name><command-args>the bug</command-args>")).toBe("/fix the bug");
	});
});

describe("eventsOf", () => {
	const base = { uuid: "u", sessionId: "s", timestamp: "2026-01-01T00:00:00Z", cwd: "/Users/me/work/a" };
	test("keeps text and tool calls, skips thinking and tool results", () => {
		const events = eventsOf({ ...base, type: "assistant", message: { content: [
			{ type: "thinking", text: "hmm" }, { type: "text", text: "hi" }, { type: "tool_use", name: "Bash", input: { command: "ls" } }] } });
		expect(events.map((e) => [e.uuid, e.kind, e.tool, e.project])).toEqual([["u:1", "reply", null, "work"], ["u:2", "tool", "Bash", "work"]]);
		expect(eventsOf({ ...base, type: "user", message: { content: [{ type: "tool_result", text: "out" }] } })).toEqual([]);
	});
	test("a subagent's text is tool output, not the session's prompt", () => {
		expect(eventsOf({ ...base, type: "user", isSidechain: true, message: { content: "go" } })).toMatchObject([{ kind: "tool", tool: "subagent" }]);
	});
});

describe("ingestFile", () => {
	let dir: string;
	let received: XmEvent[] = [];
	const server = Bun.serve({ port: 0, async fetch(req) {
		received.push(...((await req.json()) as { events: XmEvent[] }).events);
		return Response.json({ inserted: 0 });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-")); });
	afterAll(async () => { server.stop(true); await rm(dir, { recursive: true, force: true }); });

	test("reads only new complete lines on each run", async () => {
		received = [];
		const path = join(dir, "a.jsonl");
		const state = {};
		await Bun.write(path, `${line("1", "one")}\n${line("2", "two").slice(0, 20)}`);
		expect(await ingestFile(config, path, state)).toBe(1);
		await Bun.write(path, `${line("1", "one")}\n${line("2", "two")}\n`);
		expect(await ingestFile(config, path, state)).toBe(1);
		expect(received.map((e) => e.uuid)).toEqual(["1", "2"]);
	});

	test("a line of 40 MB and an event with a wrong date do not stop a session", async () => {
		received = [];
		const path = join(dir, "long.jsonl"), state: Record<string, { offset: number; size: number }> = {};
		const wrong = JSON.stringify({ ...JSON.parse(line("2", "two")), timestamp: "soon" });
		await Bun.write(path, `${line("1", "one")}\n${wrong}\n{"x":"${"y".repeat(40 * 1024 * 1024)}"}\n${line("3", "three")}\n`);
		expect(await ingestFile(config, path, state)).toBe(2);
		expect(received.map((e) => e.uuid)).toEqual(["1", "3"]);
		expect(state[path].offset).toBe((await stat(path)).size);
	});

	test("invalid UTF-8 does not shift the offset and lose later lines", async () => {
		received = [];
		const path = join(dir, "b.jsonl");
		const state: Record<string, { offset: number; size: number }> = {};
		const bad = Buffer.concat([Buffer.from('{"x":"'), Buffer.alloc(200, 0xff), Buffer.from('"}\n')]);
		await Bun.write(path, bad);
		await ingestFile(config, path, state);
		expect(state[path].offset).toBe((await stat(path)).size);
		await Bun.write(path, Buffer.concat([bad, Buffer.from(`${line("3", "three")}\n${line("4", "four")}\n`)]));
		await ingestFile(config, path, state);
		expect(received.map((e) => e.uuid)).toEqual(["3", "4"]);
	});
});

describe("parseIngestArgs", () => {
	test("accepts what the Stop hook sends", () => {
		expect(parseIngestArgs(["--own", "/t/a.jsonl", "--recent", "--account", "me@example.com"]))
			.toMatchObject({ files: ["/t/a.jsonl"], own: true, recent: true, account: "me@example.com" });
	});
	test("rejects typos, bad numbers and no work", () => {
		for (const argv of [["--sinc-days", "3"], ["--since-days", "x"], ["notes.txt"], []]) expect(() => parseIngestArgs(argv)).toThrow();
	});
});
