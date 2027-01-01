import { expect, test } from "bun:test";
import { webPage } from "./page";
import { fenced, isCut, render, transcript } from "./transcript";
import { OldMemoryError } from "./usage";

test("a fence is longer than the backticks in the text", () => {
	expect(fenced("ls")).toBe("```\nls\n```");
	expect(fenced("a ```` b")).toBe("`````\na ```` b\n`````");
});
test("a text is cut when it is shorter than its length, also with emoji and at the API's own limit", () => {
	expect(isCut({ ts: "", kind: "prompt", tool: null, text: "abc", length: 5 })).toBe(true);
	expect(isCut({ ts: "", kind: "prompt", tool: null, text: "abc" })).toBe(true);
	expect(isCut({ ts: "", kind: "prompt", tool: null, text: "😀😀", length: 2 })).toBe(false);
	expect(isCut({ ts: "", kind: "prompt", tool: null, text: "x".repeat(50_000), length: 90_000 })).toBe(false);
});
test("the document has a title, where it ran, and every entry", () => {
	const session = { session_id: "s1", project: "p", machine: "mac", client: "codex", first_ts: "2026-01-01T10:00:00.000Z", last_ts: "2026-01-01T10:05:00.000Z", first_prompt: "fix\nthe tunnel" };
	expect(render(session, [{ ts: "2026-01-01T10:00:00.000Z", kind: "prompt", tool: null, text: "fix\nthe tunnel" }, { ts: "2026-01-01T10:01:00.000Z", kind: "tool", tool: "Bash", text: "ls" }]))
		.toBe("# fix the tunnel\n\n- Project: p\n- Machine: mac (codex)\n- Time: 2026-01-01 10:00 to 2026-01-01 10:05 UTC\n- Session: s1\n\n## Prompt, 2026-01-01 10:00\n\nfix\nthe tunnel\n\n## Tool: Bash, 2026-01-01 10:01\n\n```\nls\n```");
});
test("the tags of a session stand above it, and no tag or name shows as a tool call", () => {
	const ts = "2026-01-01T10:00:00.000Z", session = { session_id: "s1", project: "p", machine: "mac", first_ts: ts, last_ts: ts, first_prompt: "my name" };
	const about = [["title:1", "session_name", "my name"], ["tag:2", "session_tag", "work"], ["tag:1", "session_tag", "a<b"]].map(([uuid, tool, text]) => ({ uuid, ts, kind: "tool", tool: tool!, text: text! }));
	const events = [...about, { uuid: "x", ts, kind: "prompt", tool: null, text: "hi" }, { uuid: "y", ts, kind: "tool", tool: "session_tag", text: "a tool of that name" }];
	const text = render(session, events), html = webPage(session, events);
	expect(text).toContain("- Session: s1\n- Tags: #a<b #work\n\n## Prompt");
	expect(text.match(/## Tool/g)).toHaveLength(1);
	expect(html).toContain("UTC, #a&#60;b #work</p>");
	expect(html.match(/<details>/g)).toHaveLength(1);
});
test("every page is read, and an older memory that cuts the texts is an error", async () => {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const query = new URL(request.url).searchParams, offset = Number(query.get("offset"));
		const event = { ts: "2026-01-01T10:00:00.000Z", kind: "reply", tool: null, text: `part ${offset}`, length: query.get("id") === "old" ? 900 : 6 };
		return Response.json({ session: { session_id: "s", project: "p", machine: "m", first_ts: event.ts, last_ts: event.ts, first_prompt: "q" }, total: 3, next_offset: offset < 2 ? offset + 1 : null, events: [event] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		const { text } = await transcript(config, "s");
		expect([0, 1, 2].every((n) => text.includes(`part ${n}`))).toBe(true);
		expect(transcript(config, "old")).rejects.toThrow(OldMemoryError);
	} finally { await Bun.sleep(50); await server.stop(true); }
});
