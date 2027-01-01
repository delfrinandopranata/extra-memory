import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLlxprtFile, keepLlxprtTurn, llxprtEvents, llxprtFile, llxprtMeta, llxprtTyped, takeLlxprtTurns } from "./llxprt";

const ID = "1e677af4-c810-413c-a177-cb9c641ae139", NAME = `session-2026-12-01T10-00-00-${ID.slice(0, 12)}.jsonl`;
const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, second)).toISOString();
const line = (seq: number, content: object, second = seq) => JSON.stringify({ v: 1, seq, ts: at(second), type: "content", payload: { content } });
const human = (text: string, promptId = `${ID}#1`, more: object[] = []) => ({ speaker: "human", blocks: [{ type: "text", text }, ...more], metadata: { promptId } });
const ai = (...blocks: object[]) => ({ speaker: "ai", blocks });
const START = JSON.stringify({ v: 1, seq: 1, ts: at(0), type: "session_start", payload: { sessionId: ID, workspaceDirs: ["/work/shop"] } });
const read = (raw: string) => llxprtEvents(raw, { session: ID, cwd: "/work/shop" }), short = (raw: string) => read(raw).map((e) => [e.kind, e.tool, e.text]);

test("prompts, replies and tool calls of a session", () => {
	expect(short(line(2, human("fix the parser", `${ID}#1`, [{ type: "text", text: "text of a hook" }])))).toEqual([["prompt", null, "fix the parser"]]);
	expect(short(line(3, ai({ type: "thinking", thought: "hm" }, { type: "text", text: "I look." }, { type: "tool_call", id: "a", name: "replace", parameters: { absolute_path: "/work/shop/a.ts", new_string: "b" } }, { type: "tool_call", id: "b", name: "glob" }))))
		.toEqual([["reply", null, "I look."], ["tool", "replace", '{"file_path":"/work/shop/a.ts","new_string":"b"}'], ["tool", "glob", "{}"]]);
	expect(short(line(4, human("I ran the following shell command:\n```sh\nnpm test\n```\n\nThis produced: ok")))).toEqual([["tool", "run_shell_command", '{"command":"npm test"}']]);
	expect(read(line(2, human("x")))[0]).toMatchObject({ uuid: `llxprt:${ID}:2:0`, session_id: ID, project: "shop", cwd: "/work/shop", client: "llxprt" });
	// A prompt stands before its answer, also when both were written in the same moment.
	expect(read(line(2, human("x"), 5))[0]!.ts < read(line(3, ai({ type: "text", text: "y" }), 5))[0]!.ts).toBe(true);
});
test("what nobody typed is left out", () => {
	for (const raw of [START, line(5, human("text of a hook", `${ID}#1#continuation#2`)), line(6, { speaker: "tool", blocks: [{ type: "tool_response" }] }), line(7, { ...ai({ type: "text", text: "sum" }), metadata: { isSummary: true } }),
		line(8, { ...human("go on"), metadata: { synthetic: true } }), JSON.stringify({ seq: 9, ts: at(9), type: "session_event", payload: {} })]) expect(read(raw)).toEqual([]);
	expect(llxprtTyped("# extra-memory: recent work in shop (times UTC)\n- a\n\nSearch past work with the extra-memory tools: search, then session for one session.\n\nfix it")).toBe("fix it");
	expect(llxprtTyped("# extra-memory: my title\nfix it")).toBe("# extra-memory: my title\nfix it");
});
test("a session's file is found by its id", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-llxprt-")), path = join(dir, "abc", "chats", NAME);
	try {
		await Bun.write(path, `${START}\n`);
		expect(await llxprtFile(ID, dir)).toBe(path);
		expect(await llxprtFile("ffffffff-c810-413c", dir)).toBeNull();
		expect(await llxprtFile("../x", dir)).toBeNull();
		expect(await llxprtMeta(path)).toEqual({ session: ID, cwd: "/work/shop" });
		expect(isLlxprtFile(`/home/me/.local/state/llxprt-code/tmp/abc/chats/${NAME}`)).toBe(true);
		expect(isLlxprtFile(`/home/me/.gemini/tmp/abc/chats/${NAME}`)).toBe(false);
		expect(isLlxprtFile("/home/me/.local/state/llxprt-code/tmp/abc/token-usage/a.jsonl")).toBe(false);
	} finally { await rm(dir, { recursive: true }); }
});
test("turns of a one-off run wait until it ends, and those that LLxprt wrote down are not sent twice", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-llxprt-")), path = join(dir, NAME), kept = join(dir, "kept");
	const turn = (prompt: string, prompt_response: string, second: number) => keepLlxprtTurn({ session_id: ID, cwd: "/work/shop", timestamp: at(second), prompt, prompt_response }, kept);
	try {
		await turn("list the files", "a.ts", 3);
		expect((await takeLlxprtTurns(ID, null, kept)).map((e) => [e.kind, e.text, e.project])).toEqual([["prompt", "list the files", "shop"], ["reply", "a.ts", "shop"]]);
		expect(await takeLlxprtTurns(ID, null, kept)).toEqual([]);
		// The first turn took 30 seconds in the terminal. The second is a one-off run that went on with it, with the same words.
		await Bun.write(path, `${[START, line(2, human("go on"), 1), line(3, ai({ type: "text", text: "Done." }), 30)].join("\n")}\n`);
		await turn("go on", "Done.", 31);
		await turn("go on", "Done.", 50);
		await turn("", "", 51);
		expect((await takeLlxprtTurns(ID, path, kept)).map((e) => e.ts)).toEqual([new Date(Date.parse(at(50)) - 1).toISOString(), at(50)]);
		// A session that was killed leaves nothing behind for good.
		await turn("lost", "", 60);
		await utimes(join(kept, `${ID}.jsonl`), 1, 1);
		await takeLlxprtTurns("another-session", null, kept);
		expect(await readdir(kept)).toEqual([]);
	} finally { await rm(dir, { recursive: true }); }
});
