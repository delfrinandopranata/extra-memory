import { expect, test } from "bun:test";
import { changedLine, output, renderContext } from "./hook";

const session = (id: string, over = {}) => ({ session_id: id, machine: "mac", account: null, client: "codex", last_ts: "2026-12-01T10:00:00Z", first_prompt: `ask ${id}`, last_reply: `answer ${id}`, ...over });
const context = (pinned: ReturnType<typeof session>[] | undefined, sessions = [session("a"), session("b")]) => renderContext({ project: "shop", pinned, sessions, work_state: [] });

test("pins come before the recent sessions, and a pinned session is not repeated", () => {
	const text = context([session("n", { client: "note", first_prompt: "never  on\nfriday", last_reply: null }), session("b")]);
	expect(text).toContain("Pinned by the user:\n- 2026-12-01 never on friday\n- 2026-12-01 ask b\n  last reply: answer b\n\nRecent sessions:\n");
	expect(context([session("a")], [session("a")])).not.toContain("Recent sessions");
	expect(text.split("ask b")).toHaveLength(2);
	for (const none of [undefined, []]) expect(context(none)).not.toContain("Pinned");
});
test("many long pins leave room, and the rest is counted", () => {
	const text = context(Array.from({ length: 20 }, (_, i) => session(`p${i}`, { client: "note", first_prompt: "x".repeat(5000) })));
	expect(text).toContain("- … 16 more (context)");
	expect(text.length).toBeLessThan(4000);
	expect(text).toContain("ask a");
});
test("a recent session names the files it changed, as many as fit in a short line", () => {
	expect(context(undefined, [session("a", { files: ["src/a.ts", "b.ts"], files_changed: 12 }), session("b")])).toContain("  last reply: answer a\n  changed: src/a.ts, b.ts and 10 more\n- 2026-12-01 10:00 [mac · codex] ask b\n  last reply: answer b\n\n");
	expect(changedLine(["x".repeat(100), "y".repeat(100)], 2)).toBe(`changed: ${"x".repeat(100)} and 1 more`);
	expect(changedLine(["x".repeat(200)], 1)).toBe("changed 1 file");
	expect(changedLine([], 0)).toBeNull();
	expect(changedLine()).toBeNull();
});
test("Hermes Agent gets its text as JSON of its own, and nothing when there is none", () => {
	expect(output("hermes", "prompt", "pre_llm_call", "past work")).toBe('{"context":"past work"}');
	expect(output("hermes", "stop", "on_session_end", null)).toBeNull();
});
