import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { databases } from "../test/databases";
import type { Db } from "./db";
import { handleXm, migrateXm } from "./xm";

describe.each(databases)("token counts on %s", (_name, open) => {
	let sql: Db;
	const run = `tokens-${Date.now()}`, project = `${run}-p`;
	const call = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
		const request = new Request(`http://x${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
		const response = await handleXm(sql, request, new URL(request.url).pathname);
		return { status: response.status, body: await response.json() as any };
	};
	const event = (session: string, more = {}) => ({ uuid: `${run}-${session}`, session_id: `${run}-${session}`, ts: "2026-05-01T10:00:00Z", kind: "prompt", text: "hi", project, machine: "mac", client: "claude-code", ...more });
	const count = (n: number, session: string, more = {}) => ({ uuid: `${run}-t${n}`, session_id: `${run}-${session}`, ts: "2026-05-01T22:30:00Z", model: "opus", input: 1, output: 10, cache_read: 100, cache_write: 5, ...more });
	const counted = async (more = "") => (await call(`/x/tokens?project=${project}&since=2026-04-01${more}`)).body;
	beforeAll(async () => {
		sql = await open();
		await migrateXm(sql);
		await call("/x/ingest", { events: [event("a"), event("b", { machine: "box", client: "codex" })] });
	});
	afterAll(async () => { await sql?.close(); });

	test("each answer counts once, with its highest output, for sessions that are stored", async () => {
		expect((await call("/x/tokens", { counts: [count(1, "a", { output: 1 }), count(1, "a"), count(2, "b", { model: null, ts: "2026-05-03T10:00:00Z", input: 3_000_000_000 }), count(3, "unknown")] })).body).toEqual({ stored: 2 });
		expect((await call("/x/tokens", { counts: [count(1, "a", { output: 4, input: 9 })] })).body).toEqual({ stored: 0 });
		expect((await call("/x/tokens", { counts: [count(1, "a", { output: 12 })] })).body).toEqual({ stored: 1 });
		const all = await counted();
		expect(all.totals).toEqual({ sessions: 2, input: 3_000_000_001, output: 22, cache_read: 200, cache_write: 10 });
		expect(all.models.map((m: any) => [m.model, m.output])).toEqual([["opus", 12], ["unknown", 10]]);
		expect(all.sessions.map((s: any) => [s.session_id, s.first_prompt, s.client, s.output, s.input])).toEqual([[`${run}-a`, "hi", "claude-code", 12, 1], [`${run}-b`, "hi", "codex", 10, 3_000_000_000]]);
		expect(all.sessions[1].models).toEqual([{ model: "unknown", input: 3_000_000_000, output: 10, cache_read: 100, cache_write: 5 }]);
		expect(all.days.map((d: any) => [d.day, d.sessions])).toEqual([["2026-05-03", 1], ["2026-05-01", 1]]);
		expect([all.clients.map((c: any) => c.client), all.machines.map((m: any) => m.machine), all.projects.map((p: any) => p.project)]).toEqual([["claude-code", "codex"], ["mac", "box"], [project]]);
		expect(all.projects[0]).toMatchObject({ sessions: 2, output: 22, models: [{ model: "opus", sessions: 1, output: 12 }, { model: "unknown", sessions: 1, output: 10 }] });
	});
	test("days follow the time zone, and filters leave out the rest", async () => {
		expect((await counted("&timezone=Asia/Singapore&client=Claude-Code")).days.map((d: any) => d.day)).toEqual(["2026-05-02"]);
		expect((await counted("&machine=box")).totals).toMatchObject({ sessions: 1, output: 10 });
		expect((await counted("&until=2026-05-02")).totals).toMatchObject({ sessions: 1, output: 12 });
		expect((await call(`/x/session?id=${run}-a`)).body.session.tokens).toEqual({ input: 1, output: 12, cache_read: 100, cache_write: 5, models: ["opus"], per_model: [{ model: "opus", input: 1, output: 12, cache_read: 100, cache_write: 5 }] });
		expect((await call(`/x/session?id=${run}-b`)).body.session.tokens).toMatchObject({ input: 3_000_000_000, models: [] });
		await call("/x/session/tag", { id: `${run}-b`, add: ["acme"] });
		expect((await counted("&tag=acme")).totals).toMatchObject({ sessions: 1, output: 10 });
		await call("/x/session/tag", { id: `${run}-a`, add: ["acme", "both"] });
		expect((await counted()).tags).toEqual([
			{ tag: "acme", sessions: 2, input: 3_000_000_001, output: 22, cache_read: 200, cache_write: 10, models: [expect.objectContaining({ model: "opus", output: 12 }), expect.objectContaining({ model: "unknown", output: 10 })] },
			{ tag: "both", sessions: 1, input: 1, output: 12, cache_read: 100, cache_write: 5, models: [{ model: "opus", sessions: 1, input: 1, output: 12, cache_read: 100, cache_write: 5 }] }]);
		expect((await counted("&machine=box")).tags.map((t: any) => [t.tag, t.output])).toEqual([["acme", 10]]);
		expect(await counted("&since=2027-01-01&machine=none")).toMatchObject({ totals: { sessions: 0, input: 0 }, days: [], models: [], tags: [], sessions: [] });
	});
	test("weeks begin on Monday, and a session counts once in each", async () => {
		const day = (n: number, ts: string) => count(n, "a", { ts: `${ts}T10:00:00Z`, output: 1 });
		await call("/x/tokens", { counts: [day(20, "2025-12-28"), day(21, "2025-12-29"), day(22, "2026-01-01"), day(23, "2026-01-05")] });
		const periods = async (per: string) => (await call(`/x/tokens?project=${project}&since=2025-12-01&until=2026-02-01&per=${per}`)).body.periods.map((p: any) => [p.start, p.sessions, p.output]);
		expect(await periods("week")).toEqual([["2026-01-05", 1, 1], ["2025-12-29", 1, 2], ["2025-12-22", 1, 1]]);
		expect(await periods("month")).toEqual([["2026-01", 1, 2], ["2025-12", 1, 2]]);
		expect((await counted("&until=2026-04-02&per=week")).periods).toEqual([]);
		expect("periods" in await counted()).toBe(false);
		expect((await call("/x/tokens?per=year")).status).toBe(400);
		await sql`DELETE FROM xm.tokens WHERE ts < '2026-04-01' AND uuid LIKE ${`${run}-t2%`}`;
	});
	test("counts that are not valid are refused", async () => {
		for (const counts of [undefined, {}, [null], [count(9, "a", { output: -1 })], [count(9, "a", { input: 1.5 })], [count(9, "a", { ts: "soon" })], [count(9, "a", { uuid: "" })], [count(9, "a", { model: "a\u0000" })]]) {
			expect((await call("/x/tokens", { counts })).status).toBe(400);
		}
	});
	test("an export has them, and its import brings them back", async () => {
		const { body } = await call(`/x/export?part=events&project=${project}`);
		const mine = body.rows.filter((r: any) => r.tokens);
		expect(mine.map((r: any) => [r.uuid, r.tokens.length]).sort()).toEqual([[`${run}-a`, 1], [`${run}-b`, 1]]);
		const before = (await counted()).totals;
		await sql`DELETE FROM xm.sessions WHERE project = ${project}`;
		await sql`DELETE FROM xm.events WHERE project = ${project}`;
		expect((await counted()).totals.sessions).toBe(0);
		expect((await call("/x/ingest", { events: body.rows })).status).toBe(200);
		expect((await counted()).totals).toEqual(before);
		expect((await call("/x/ingest", { events: [{ ...body.rows[0], tokens: [{ uuid: 1 }] }] })).status).toBe(400);
	});
	test("they go with their session", async () => {
		await call(`/x/session?id=${run}-b`, undefined, "DELETE");
		expect((await counted()).totals).toMatchObject({ sessions: 1, output: 12 });
		expect((await call("/x/tokens", { counts: [count(2, "b")] })).body).toEqual({ stored: 0 });
	});
});
