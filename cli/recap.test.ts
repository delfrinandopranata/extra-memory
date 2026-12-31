import { expect, test } from "bun:test";
import { render, type Entry } from "./recap";

const entry = (over: Partial<Entry>): Entry => ({ day: "2026-12-28", project: "shop", session_id: "s", machine: "mac", client: "codex",
	first_ts: "2026-12-28T02:05:00Z", last_ts: "2026-12-28T03:10:00Z", events: 9, prompts: 1, first_prompt: "fix the cart", last_reply: "Done.\n\n# All *green*", ...over });

test("days, projects and sessions become Markdown that stored text cannot break", () => {
	expect(render([entry({ files: ["src/a_b.ts", "2", "3", "4", "5", "6"], files_changed: 12 }), entry({ first_prompt: "add tests", last_ts: "2026-12-28T02:05:09Z", prompts: 2, last_reply: null }), entry({ day: "2026-12-27", project: "blog", client: null })], "Asia/Jakarta"))
		.toBe(`## Monday 2026-12-28

2 sessions, 3 prompts

### shop

- 09:05 to 10:10: fix the cart (codex on mac, 1 prompt)
  - Changed: src/a\\_b.ts, 2, 3, 4, 5 and 7 more
  - Last reply: Done. \\# All \\*green\\*
- 09:05: add tests (codex on mac, 2 prompts)

## Sunday 2026-12-27

1 session, 1 prompt

### blog

- 09:05 to 10:10: fix the cart (mac, 1 prompt)
  - Last reply: Done. \\# All \\*green\\*`);
});
