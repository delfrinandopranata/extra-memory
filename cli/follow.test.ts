import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { follow } from "./follow";

test("shows the newest events, then each new one once, also after the memory was away", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-follow-")), sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	let away = false;
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => (away ? new Response("away", { status: 503 }) : handleXm(sql, request, new URL(request.url).pathname)) });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, stop = new AbortController(), out: string[] = [], problems: string[] = [];
	const store = (n: number, minutesAgo: number, more = {}) => fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [{ uuid: `f-${n}`, session_id: "s", project: "p", ts: new Date(Date.now() - minutesAgo * 60_000).toISOString(), kind: "prompt", text: `text\n${n}`, machine: "m", ...more }] }) });
	const until = async (done: () => boolean) => { for (let i = 0; i < 500 && !done(); i++) await Bun.sleep(10); };
	const numbers = () => out.map((o) => JSON.parse(o).uuid);
	try {
		for (const [n, ago] of [[1, 300], [2, 30], [3, 20], [4, 10]]) await store(n, ago);
		const running = follow(config, { project: "p", kind: "prompt", machine: undefined }, { json: true, show: 2, pause: 10, signal: stop.signal, out: (t) => out.push(t), problem: (t) => problems.push(t) });
		await until(() => out.length === 2);
		expect(numbers()).toEqual(["f-3", "f-4"]);
		await store(5, 15); // done before the newest one, sent after it
		await store(6, 0, { project: "other" });
		await store(7, 0, { kind: "reply" });
		await until(() => out.length === 3);
		away = true;
		await until(() => problems.length === 1);
		away = false;
		await store(8, 0);
		await until(() => out.length === 4 && problems.length === 2);
		expect(numbers()).toEqual(["f-3", "f-4", "f-5", "f-8"]);
		expect(problems.map((p) => p.slice(0, 26))).toEqual(["The memory does not answer", "The memory answers again."]);
		stop.abort();
		await running;
		const lines: string[] = [], ended = AbortSignal.abort();
		await follow(config, {}, { show: 1, pause: 1, signal: ended, out: (t) => lines.push(t) });
		expect(lines).toEqual([expect.stringMatching(/^\d\d:\d\d:\d\d  m  p  prompt  text 8$/)]);
		await follow(config, {}, { show: 0, signal: ended, out: (t) => lines.push(t) });
		expect(lines.length).toBe(1);
		expect((await fetch(`${config.url}/x/events?kind=nothing`)).status).toBe(400);
	} finally { stop.abort(); await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); }
}, 30_000);
