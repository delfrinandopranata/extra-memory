import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "./report";

test("sums the work of a time up per project, the longest first", async () => {
	const now = new Date(2027, 0, 10, 12), at = (day: number, hour = 10) => new Date(2027, 0, day, hour).toISOString();
	const entry = (day: number, project: string, session_id: string, first_prompt: string, client = "codex") => ({ day: `2027-01-${String(day).padStart(2, "0")}`, project, session_id, machine: "secret-mac", client, first_ts: at(day), last_ts: at(day), events: 2, prompts: 1, first_prompt, last_reply: "private reply" });
	const queries: string[] = [];
	let empty = false;
	const server = Bun.serve({ port: 0, fetch(req) {
		const { pathname, searchParams } = new URL(req.url);
		queries.push(`${pathname} ${searchParams.get("project")}`);
		const since = searchParams.get("since")!, until = searchParams.get("until");
		if (pathname === "/x/recap") return Response.json({ since, until, truncated: false, entries: empty ? [] : [entry(9, "shop", "s1", "fix # the <b>cart"), entry(8, "blog", "s2", "write"), entry(7, "shop", "s1", "fix # the <b>cart"), entry(7, "shop", "n", "a note", "note")] });
		if (pathname === "/x/hours") return Response.json({ since, seconds: empty ? 0 : 5400, days: empty ? [] : [{ day: "a", seconds: 3000 }, { day: "b", seconds: 2400 }], projects: empty ? [] : [{ project: "shop", seconds: 3600 }, { project: "blog", seconds: 1800 }],
			entries: empty ? [] : [{ project: "shop", seconds: 3000 }, { project: "shop", seconds: 600 }, { project: "blog", seconds: 1800 }] });
		return Response.json({ project: null, lists: empty ? [] : [{ project: "shop", list: "l", state: {}, items: [{ task: "Ship", status: "done", updated: at(8) }, { task: "Long ago", status: "done", updated: new Date(2026, 0, 1).toISOString() }, { task: "Test", status: "doing", updated: at(8) }, { task: "Call", status: "todo", due: "2027-01-09", updated: at(8) }] },
			{ project: "other", list: "l", state: {}, items: [{ task: "not worked on", status: "todo", updated: at(8) }] }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { text } = await report(config, {}, false, now);
		expect(text).toBe(["# Work from 2027-01-04 to 2027-01-10", "", "1h 30m on 2 days, 2 sessions, 1 to-do item finished", "", "## shop, 1h 00m", "", "Finished:", "", "- Ship (2027-01-08)", "", "Worked on:", "", "- fix \\# the \\<b\\>cart (2027-01-07 to 2027-01-09)", "",
			"Open:", "", "- Call (overdue since 2027-01-09)", "- Test (in progress)", "", "## blog, 0h 30m", "", "Worked on:", "", "- write (2027-01-08)"].join("\n"));
		const earlier = (await report(config, { project: "shop", since: at(1, 0), until: at(9, 0) }, false, now)).text;
		expect(earlier).toStartWith("# Work from 2027-01-01 to 2027-01-08\n");
		expect(earlier).not.toContain("Open:");
		expect(queries.slice(3)).toContain("/x/work-state shop");
		const html = (await report(config, {}, true, now)).text;
		expect(html).toStartWith("<!DOCTYPE html>");
		expect(html).toContain('<h2 dir="auto">shop <span class="soft">1h 00m</span></h2><h3>Finished</h3><ul><li dir="auto">Ship <span class="soft">2027-01-08</span></li></ul>');
		expect(html).toContain("fix # the &#60;b&#62;cart");
		expect(html).not.toMatch(/<script|secret-mac|private reply|<b>cart/);
		const priced = await report(config, { rate: 90 }, false, now);
		expect(priced.text).toContain("\n1h 30m on 2 days, 135.00 at 90 an hour, 2 sessions, 1 to-do item finished\n\n## shop, 1h 00m, 90.00\n");
		expect(priced.data).toMatchObject({ rate: 90, amount: 135, projects: [{ project: "shop", amount: 90 }, { project: "blog", amount: 45 }] });
		expect((await report(config, { rate: 90 }, true, now)).text).toContain('blog <span class="soft">0h 30m, 45.00</span>');
		expect((await report(config, { rate: 90, round: 15 }, false, now)).text).toContain("\n1h 45m on 2 days, 157.50 at 90 an hour (each day rounded up to steps of 15 minutes), 2 sessions, 1 to-do item finished\n\n## shop, 1h 15m, 112.50\n");
		empty = true;
		expect((await report(config, {}, false, now)).text).toBe("No work is stored from 2027-01-04 to 2027-01-10.");
	} finally { server.stop(true); }
});
test("a report with a tag has only its sessions, and no to-do items", async () => {
	const queries: string[] = [];
	let old = false;
	const server = Bun.serve({ port: 0, fetch(req) {
		const { pathname, searchParams } = new URL(req.url), tag = searchParams.get("tag")?.toLowerCase();
		queries.push(`${pathname} ${tag}`);
		return Response.json({ ...(old ? {} : { tag }), since: searchParams.get("since"), until: null, truncated: false, entries: [], seconds: 0, days: [], projects: [] });
	} });
	try {
		const run = () => report({ url: `http://127.0.0.1:${server.port}`, token: "x" }, { tag: "Acme" }, false, new Date(2027, 0, 10, 12));
		expect((await run()).text).toBe("No work with the tag #acme is stored from 2027-01-04 to 2027-01-10.");
		expect(queries.sort()).toEqual(["/x/hours acme", "/x/recap acme"]);
		old = true;
		await expect(run()).rejects.toThrow();
	} finally { server.stop(true); }
});
test("the longest pause that counts goes to the hours, and an older memory says that it can't", async () => {
	const asked: string[] = [];
	let known = true;
	const server = Bun.serve({ port: 0, fetch(req) {
		const { pathname, searchParams } = new URL(req.url), pause = searchParams.get("pause");
		if (pause) asked.push(`${pathname} ${pause}`);
		return Response.json({ since: searchParams.get("since"), until: null, truncated: false, entries: [], lists: [], pause_minutes: known && pause ? Number(pause) : 15, seconds: 0, days: [], projects: [] });
	} });
	try {
		const run = () => report({ url: `http://127.0.0.1:${server.port}`, token: "x" }, { pause: "30" });
		await run();
		expect(asked).toEqual(["/x/hours 30"]);
		known = false;
		await expect(run()).rejects.toThrow();
	} finally { server.stop(true); }
});
test("what the AI models read and wrote, and what that costs", async () => {
	const sum = (input: number, output: number, cache_read = 0) => ({ sessions: 1, input, output, cache_read, cache_write: 0 });
	let old = false, asked = 0;
	const server = Bun.serve({ port: 0, fetch(req) {
		const { pathname, searchParams } = new URL(req.url), since = searchParams.get("since");
		if (pathname === "/x/tokens") {
			asked++;
			return old ? Response.json({ error: "not found" }, { status: 404 }) : Response.json({ since, totals: sum(1_000_000, 20_000, 500_000), models: [{ model: "big-1", ...sum(1_000_000, 10_000) }, { model: "<new>", ...sum(0, 10_000, 500_000) }], projects: [{ project: "shop", ...sum(1_000_000, 20_000, 500_000), models: [{ model: "big-1", ...sum(1_000_000, 10_000) }] }] });
		}
		return Response.json({ since, until: null, truncated: false, entries: [], lists: [], seconds: 5400, days: [{ day: "a" }], projects: [{ project: "shop", seconds: 3600 }, { project: "blog", seconds: 1800 }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" }, prices = join(tmpdir(), `xm-prices-${process.pid}.json`);
	try {
		expect((await report(config, {})).text).not.toContain("tokens");
		expect(asked).toBe(0);
		const { text, data } = await report(config, { tokens: true });
		expect(text).toContain("0 sessions\n\nAI models read 1.5M tokens and wrote 20.0k.\n\n## shop, 1h 00m\n\nAI models read 1.5M tokens and wrote 20.0k.\n\n## blog, 0h 30m");
		expect(data).toMatchObject({ tokens: { read: 1_500_000, written: 20_000 }, projects: [{ project: "shop", tokens: { written: 20_000 } }, { project: "blog" }] });
		await Bun.write(prices, JSON.stringify({ big: { input: 5, output: 25 } }));
		expect((await report(config, { prices })).text).toContain("wrote 20.0k, for 5.25 without <new>, as a price is missing.\n");
		const html = (await report(config, { prices }, true)).text;
		expect(html).toContain("for 5.25 without &#60;new&#62;, as a price is missing.</p>");
		expect(html).toContain('<p class="soft">AI models read 1.5M tokens and wrote 20.0k, for 5.25</p>');
		old = true;
		await expect(report(config, { tokens: true })).rejects.toThrow();
	} finally { server.stop(true); await rm(prices, { force: true }); }
});
