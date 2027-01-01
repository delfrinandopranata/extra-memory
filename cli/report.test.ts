import { expect, test } from "bun:test";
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
		if (pathname === "/x/recap") return Response.json({ since, until, truncated: false, entries: empty ? [] : [entry(9, "shop", "s1", "fix # the cart"), entry(8, "blog", "s2", "write"), entry(7, "shop", "s1", "fix # the cart"), entry(7, "shop", "n", "a note", "note")] });
		if (pathname === "/x/hours") return Response.json({ since, seconds: empty ? 0 : 5400, days: empty ? [] : [{ day: "a" }, { day: "b" }], projects: empty ? [] : [{ project: "shop", seconds: 3600 }, { project: "blog", seconds: 1800 }] });
		return Response.json({ project: null, lists: empty ? [] : [{ project: "shop", list: "l", state: {}, items: [{ task: "Ship", status: "done", updated: at(8) }, { task: "Long ago", status: "done", updated: new Date(2026, 0, 1).toISOString() }, { task: "Test", status: "doing", updated: at(8) }, { task: "Call", status: "todo", due: "2027-01-09", updated: at(8) }] },
			{ project: "other", list: "l", state: {}, items: [{ task: "not worked on", status: "todo", updated: at(8) }] }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { text } = await report(config, {}, now);
		expect(text).toBe(["# Work from 2027-01-04 to 2027-01-10", "", "1h 30m on 2 days, 2 sessions, 1 to-do item finished", "", "## shop, 1h 00m", "", "Finished:", "", "- Ship (2027-01-08)", "", "Worked on:", "", "- fix \\# the cart (2027-01-07 to 2027-01-09)", "",
			"Open:", "", "- Call (overdue since 2027-01-09)", "- Test (in progress)", "", "## blog, 0h 30m", "", "Worked on:", "", "- write (2027-01-08)"].join("\n"));
		const earlier = (await report(config, { project: "shop", since: at(1, 0), until: at(9, 0) }, now)).text;
		expect(earlier).toStartWith("# Work from 2027-01-01 to 2027-01-08\n");
		expect(earlier).not.toContain("Open:");
		expect(queries.slice(3)).toContain("/x/work-state shop");
		empty = true;
		expect((await report(config, {}, now)).text).toBe("No work is stored from 2027-01-04 to 2027-01-10.");
	} finally { server.stop(true); }
});
