import { expect, test } from "bun:test";
import { csvOf, everyPage, type Row } from "./sessions";

const row = (n: number, more: Partial<Row> = {}): Row => ({ session_id: `s${n}`, project: "shop", machine: "mac", client: "codex", first_ts: "2026-01-01T10:20:30.000Z", last_ts: "2026-01-01T11:00:00.000Z", events: 3, first_prompt: `work ${n}`, tags: [], ...more });

test("reads every page, each session once, or only as many as asked for", async () => {
	const all = Array.from({ length: 250 }, (_, n) => row(n)), asked: (number | undefined)[][] = [];
	const ask = async (limit: number, offset?: number) => {
		asked.push([limit, offset]);
		const from = Math.max(0, (offset ?? 0) - (offset ? 1 : 0)); // a new session has moved the list by one
		return { tag: "acme", sessions: all.slice(from, from + limit), next_offset: from + limit < all.length ? from + limit : null };
	};
	const found = await everyPage(ask);
	expect(found.sessions.map((s) => s.session_id)).toEqual(all.map((s) => s.session_id));
	expect(found).toMatchObject({ tag: "acme", next_offset: null });
	asked.length = 0;
	expect((await everyPage(ask, 120)).sessions).toHaveLength(120);
	expect(asked.slice(0, 2)).toEqual([[100, undefined], [100, 100]]);
	expect((await everyPage(async () => ({ sessions: [row(1)], next_offset: 1 }))).sessions).toHaveLength(1); // never endless
	expect((await everyPage(async () => ({ sessions: [row(1)] }))).sessions).toHaveLength(1);
});

test("a title is one cell, and never a formula", () => {
	expect(csvOf([row(1, { tags: ["acme", "billing"], first_prompt: 'fix "a",\nthen b' }), row(2, { client: null, first_prompt: "=HYPERLINK(1)" }), row(3, { first_prompt: null, tags: undefined })])).toBe(`start,end,project,machine,tool,tags,title,session
2026-01-01 10:20,2026-01-01 11:00,shop,mac,codex,acme billing,"fix ""a"", then b",s1
2026-01-01 10:20,2026-01-01 11:00,shop,mac,,,'=HYPERLINK(1),s2
2026-01-01 10:20,2026-01-01 11:00,shop,mac,codex,,,s3`);
});
