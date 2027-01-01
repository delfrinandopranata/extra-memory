import { expect, test } from "bun:test";
import { batches, sendEvents, type XmEvent } from "./events";

const event = (uuid: string, length: number, tool: string | null = null): XmEvent => ({ uuid, session_id: "s", ts: "2026-01-01T10:00:00Z", kind: tool ? "tool" : "prompt", tool, text: "x".repeat(length), project: "p", cwd: null, machine: "m" });

test("edits are sent in full, the calls of other tools only in part", async () => {
	let sent: XmEvent[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { sent = (await request.json() as { events: XmEvent[] }).events; return Response.json({}); } });
	try {
		expect(await sendEvents({ url: `http://127.0.0.1:${server.port}`, token: "t" }, [event("a", 9000, "Write"), event("b", 9000, "apply_patch"), event("c", 9000, "Bash"), event("d", 1500, "Bash"), event("e", 9000)], true)).toBe(5);
	} finally { await server.stop(true); }
	expect(sent.map((e) => e.text.length)).toEqual([9000, 9000, 1501, 1500, 9000]);
});
test("a request holds at most 1,000 events and 5 million characters", () => {
	expect(batches([])).toEqual([]);
	expect(batches(Array.from({ length: 2001 }, (_, n) => event(`${n}`, 1))).map((b) => b.length)).toEqual([1000, 1000, 1]);
	expect(batches([event("a", 3_000_000), event("b", 2_000_000), event("c", 1), event("d", 6_000_000), event("e", 1)]).map((b) => b.map((e) => e.uuid))).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
});
