import { expect, test } from "bun:test";
import { renderContext } from "./hook";

const session = (id: string, over = {}) => ({ session_id: id, machine: "mac", account: null, client: "codex", last_ts: "2026-12-01T10:00:00Z", first_prompt: `ask ${id}`, last_reply: `answer ${id}`, ...over });
const context = (pinned: ReturnType<typeof session>[] | undefined, sessions = [session("a"), session("b")]) => renderContext({ project: "shop", pinned, sessions, work_state: [] });

test("pins come before the recent sessions, and a pinned session is not repeated", () => {
	const text = context([session("n", { client: "note", first_prompt: "never  on\nfriday", last_reply: null }), session("b")]);
	expect(text).toContain("Pinned by the user:\n- 2026-12-01 never on friday\n- 2026-12-01 ask b\n  last reply: answer b\n\nRecent sessions:\n");
	expect(text.split("ask b")).toHaveLength(2);
	for (const none of [undefined, []]) expect(context(none)).not.toContain("Pinned");
});
test("many long pins leave room, and the rest is counted", () => {
	const text = context(Array.from({ length: 20 }, (_, i) => session(`p${i}`, { client: "note", first_prompt: "x".repeat(5000) })));
	expect(text).toContain("- … 16 more (context)");
	expect(text.length).toBeLessThan(4000);
	expect(text).toContain("ask a");
});
