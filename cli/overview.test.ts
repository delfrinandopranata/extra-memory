import { expect, test } from "bun:test";
import { idleOf, overview } from "./overview";

test("says for each project when it was worked on, at what, and what is open", async () => {
	const at = (day: number) => new Date(2027, 0, day, 23, 30).toISOString(), now = new Date(2027, 0, 10, 0, 15);
	const all = [{ project: "shop", sessions: 3, last_ts: at(9) }, { project: "blog", sessions: 1, last_ts: at(3) }, { project: "old", sessions: 1, last_ts: at(1) }];
	const session = (client: string, first_prompt: string) => ({ session_id: client, client, machine: "m", last_ts: at(9), first_prompt });
	let projects = all;
	const server = Bun.serve({ port: 0, fetch(req) {
		const { pathname, searchParams } = new URL(req.url);
		if (pathname === "/x/projects") return Response.json({ folders: [], projects });
		if (pathname === "/x/work-state") return Response.json({ project: null, lists: [{ project: "shop", list: "a", state: {}, items: [{ task: "later", status: "todo" }, { task: "now", status: "doing" }, { task: "late", status: "todo", due: "2027-01-08" }, { task: "gone", status: "done" }] }] });
		return Response.json({ sessions: searchParams.get("project") === "shop" ? [session("note", "a note"), session("codex", "fix\nthe cart")] : [session("note", "only a note")] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { data, text } = await overview(config, 2, now);
		expect(text).toBe("shop  yesterday, 3 sessions, 3 open items (1 overdue)\n  last: fix the cart\n  next: late (overdue since 2027-01-08)\n  next: now (in progress)\n\nblog  7 days ago, 1 session\n  last: only a note\n\n2 of 3 projects. Show more with --limit, up to 50.");
		expect(data.projects[0]).toMatchObject({ project: "shop", open: 3, doing: 1, overdue: 1 });
		const names = async (only: { idle?: number; open?: boolean }) => (await overview(config, 10, now, only)).data.projects.map((p) => p.project);
		expect([await names({ idle: 1 }), await names({ idle: 2 }), await names({ idle: 7 }), await names({ idle: 8 })]).toEqual([["shop", "blog", "old"], ["blog", "old"], ["blog", "old"], ["old"]]);
		expect(await names({ open: true })).toEqual(["shop"]);
		expect((await overview(config, 10, now, { idle: 2, open: true })).text).toBe("No project with open to-do items without work for 2 days or more is stored.");
		expect([idleOf("14d"), idleOf("2w")]).toEqual([14, 14]);
		for (const wrong of ["0d", "2", "3h", "-1d", ""]) expect(() => idleOf(wrong)).toThrow("--idle must be");
		projects = [];
		expect((await overview(config, 2, now)).text).toBe("Nothing is stored yet.");
	} finally { server.stop(true); }
});
