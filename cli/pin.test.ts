import { expect, test } from "bun:test";
import { note } from "./note";
import { endOf, pin } from "./pin";

test("a pin ends after a day of this machine, or some time from now", () => {
	const now = new Date(2026, 11, 30, 15, 0), at = (...day: [number, number, number]) => new Date(...day).toISOString();
	expect(endOf("today", now)).toBe(at(2026, 11, 31));
	expect(endOf("tomorrow", now)).toBe(at(2027, 0, 1));
	expect(endOf("2027-01-31", now)).toBe(at(2027, 1, 1));
	expect(endOf("2026-12-30", now)).toBe(at(2026, 11, 31));
	expect(Date.parse(endOf("2w", now)) - now.getTime()).toBe(14 * 86_400_000);
	for (const wrong of ["2026-12-29", "0d", "2027-02-30", "2027-13-01", "friday", ""]) expect(() => endOf(wrong, now)).toThrow("--until must be");
});

test("the end is sent with a pin and with a new note, and shown", async () => {
	const sent: [string, any][] = [], until = new Date(2027, 0, 6).toISOString();
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		const path = new URL(request.url).pathname, body = request.method === "POST" ? await request.json() as any : null;
		sent.push([path, body]);
		if (body?.events) return Response.json({ inserted: 1 });
		if (body) return Response.json({ session_id: body.id, project: "shop", pinned: true, until: body.until });
		return Response.json({ project: "shop", pinned: [{ session_id: "s1", project: "shop", machine: "m", client: null, last_ts: until, first_prompt: "x", until }] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		expect((await pin(config, "s1", false, {}, until)).text).toStartWith("Pinned. Every new session of project shop sees it until 2027-01-06 00:00.");
		expect(sent[0]).toEqual(["/x/pins/until", { id: "s1", pinned: true, until }]);
		expect((await pin(config, undefined, false, {})).text).toEndWith("\n  until 2027-01-06 00:00");
		expect((await note(config, ["away"], "shop", true, "/home/u/shop", undefined, until)).text).toStartWith("Stored and pinned until 2027-01-06 00:00.");
		expect(sent.at(-1)).toMatchObject(["/x/pins/until", { until }]);
	} finally { await server.stop(true); }
});
