import { afterAll, expect, test } from "bun:test";
import { MACHINE } from "../client/common";
import { machines } from "./machines";

const requests: any[] = [];
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
	if (request.method === "GET") return Response.json({ machines: [{ machine: MACHINE, sessions: 2, last_ts: "2026-01-02T03:04:05Z" }, { machine: "old-mac", sessions: 1, last_ts: "2025-01-02T03:04:05Z" }] });
	const body = await request.json() as any;
	requests.push(body);
	return Response.json({ ...body, sessions: 1, events: 5, list_entries: 0, merged: body.to === "taken" });
} });
afterAll(() => { server.stop(true); });
const run = (args: string[], options = {}) => machines({ url: `http://127.0.0.1:${server.port}`, token: "t" }, args, { dryRun: false, force: false, ...options });

test("lists the machines, and marks this one", async () => {
	expect((await run([])).text).toBe(`Machines, latest work first (UTC)\n  2026-01-02 03:04  ${MACHINE}: 2 sessions  (this machine)\n  2025-01-02 03:04  old-mac: 1 sessions`);
});
test("renames, and does not make two machines one without a yes", async () => {
	for (const wrong of [["rename"], ["rename", "a"], ["rename", "a", " "], ["remove", "a", "b"]]) expect(run(wrong)).rejects.toThrow("usage:");
	expect(run([], { force: true })).rejects.toThrow("only apply");
	expect(requests).toEqual([]);
	expect((await run(["rename", "old-mac", "taken"], { dryRun: true })).text).toBe("Machine taken has work already. It would also get 1 sessions (5 events) and 0 list entries of old-mac.");
	if (!process.stdin.isTTY) await expect(run(["rename", "old-mac", "taken"])).rejects.toThrow("--force");
	expect(requests.every((r) => r.dry_run)).toBe(true);
	expect((await run(["rename", "old-mac", "taken"], { force: true })).text).toStartWith("Added the work of machine old-mac to taken: 1 sessions");
	expect((await run(["rename", "old-mac", "new-mac"])).text).toStartWith("Renamed machine old-mac to new-mac: 1 sessions");
	expect(requests.at(-1)).toEqual({ machine: "old-mac", to: "new-mac", dry_run: false });
});
