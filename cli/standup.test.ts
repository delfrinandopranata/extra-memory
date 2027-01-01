import { expect, test } from "bun:test";
import { standup } from "./standup";
import { OldMemoryError } from "./usage";

const now = new Date(2027, 0, 4, 9, 30), at = (day: number) => new Date(2027, 0, day, 12).toISOString();
const entry = (day: string, project: string, first_prompt: string, more = {}) => ({ day, project, session_id: first_prompt, machine: "m", client: "codex", first_ts: at(1), last_ts: at(1), events: 1, prompts: 1, first_prompt, last_reply: null, ...more });

test("shows the last day with work, today, and what is next", async () => {
	const asked: URL[] = [];
	let empty = false;
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const url = new URL(request.url);
		asked.push(url);
		if (url.pathname === "/x/recap") return Response.json({ entries: empty ? [] : [entry("2027-01-04", "blog", "draft *post*"), entry("2027-01-01", "shop", "fix the cart", { files_changed: 2 }), entry("2027-01-01", "shop", "a note", { client: "note" }), entry("2026-12-31", "shop", "older")] });
		return Response.json({ lists: empty ? [] : [{ project: "shop", list: "rel", state: {}, items: [{ task: "ship it", status: "doing", updated: at(1) }, { task: "tag", status: "done", updated: at(1) }, { task: "old", status: "done", updated: new Date(2026, 11, 30).toISOString() },
			{ task: "pay", due: "2027-01-03", updated: at(1) }, { task: "later", due: "2027-02-01", updated: at(1) }, { task: "call", status: "doing", due: "2027-01-04", updated: at(1) }] }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		const { text, data } = await standup(config, undefined, undefined, now);
		expect(text).toBe(`## Friday 2027-01-01

- shop: Done: tag
- shop: fix the cart (2 files changed)

## Today 2027-01-04

- blog: draft \\*post\\*

## Next

- shop: pay (overdue since 2027-01-03)
- shop: call (due today)
- shop: ship it (in progress)`);
		expect(data).toMatchObject({ today: "2027-01-04", last_day: "2027-01-01", next: [{ task: "pay", due: "2027-01-03" }, { task: "call" }, { task: "ship it" }] });
		expect(asked.map((u) => u.searchParams.get("project")).sort()).toEqual(["*", null as any].sort());
		expect((await standup(config, "shop", undefined, now)).text).toContain("\n- Done: tag\n- fix the cart");
		empty = true;
		expect((await standup(config, undefined, undefined, now)).text).toBe("No work in the last 14 days, and nothing is in progress or due.");
	} finally { await server.stop(true); }
});

test("with a tag: only its sessions, without to-do items", async () => {
	const asked: string[] = [];
	let tag: string | undefined = "acme", entries = [entry("2027-01-01", "shop", "fix the cart")];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) { const url = new URL(request.url); asked.push(`${url.pathname} ${url.searchParams.get("tag")}`); return Response.json({ tag, entries }); } });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		expect((await standup(config, undefined, "#Acme", now)).text).toBe("## Friday 2027-01-01\n\n- shop: fix the cart");
		expect(asked).toEqual(["/x/recap #Acme"]);
		entries = [];
		expect((await standup(config, undefined, "#Acme", now)).text).toBe("No work with the tag #acme in the last 14 days.");
		tag = undefined;
		await expect(standup(config, undefined, "acme", now)).rejects.toBeInstanceOf(OldMemoryError);
	} finally { await server.stop(true); }
});
