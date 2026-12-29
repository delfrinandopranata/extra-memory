import { expect, test } from "bun:test";
import { projects } from "./projects";

test("rename says what it will do, and does not make two projects one without being asked to", async () => {
	const done: string[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const { project, to, dry_run } = await request.json() as { project: string; to: string; dry_run: boolean };
		if (!dry_run) done.push(`${project} to ${to}`);
		return Response.json({ project, to, sessions: 2, events: 9, list_entries: 1, merged: to === "taken", dry_run });
	} });
	const run = (args: string[], options?: { dryRun: boolean; force: boolean }) => projects({ url: `http://127.0.0.1:${server.port}`, token: "t" }, args, options);
	const failure = (args: string[], options?: { dryRun: boolean; force: boolean }) => run(args, options).then(() => "ok", (e: Error) => e.constructor.name);
	const terminal = process.stdin.isTTY;
	try {
		process.stdin.isTTY = false;
		expect((await run(["rename", "old", "taken"], { dryRun: true, force: false })).text).toBe("Project taken exists already. It would also get 2 sessions (9 events) and 1 list entries of old.");
		for (const wrong of [["rename", "old"], ["rename", "old", " "], ["rename", "old", "taken"], ["add", "a", "b"]]) expect(await failure(wrong)).toBe("UsageError");
		expect(await failure(["add", "/home/x/a"], { dryRun: true, force: false })).toBe("UsageError");
		expect(done).toEqual([]);
		expect((await run(["rename", "old", "free"])).text).toStartWith("Renamed project old to free: 2 sessions (9 events) and 1 list entries.");
		expect((await run(["rename", "old", "taken"], { dryRun: false, force: true })).text).toStartWith("Added project old to taken:");
		expect(done).toEqual(["old to free", "old to taken"]);
	} finally { process.stdin.isTTY = terminal; await server.stop(true); }
});
