import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { size, space } from "./space";

test("shows what takes the space, the largest first", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-space-")), sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	try {
		expect((await space(config, 10)).data).toMatchObject({ text_bytes: 0, projects: [], clients: [], kinds: [], largest: [] });
		const event = (session_id: string, n: number, length: number, more = {}) => ({ uuid: `${session_id}-${n}`, session_id, project: "small", ts: "2026-01-01T00:00:00Z", kind: "prompt", text: "x".repeat(length), machine: "m", ...more });
		await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: [event("a", 1, 100), event("b", 1, 300), event("c", 1, 600, { project: "big", client: "codex" }), event("c", 2, 1000, { project: "big", client: "codex", kind: "reply" })] }) });
		const { data, text } = await space(config, 1);
		expect(data.text_bytes).toBeGreaterThanOrEqual(2000);
		expect([data.projects.map((p) => [p.project, p.sessions]), data.clients.map((c) => c.client), data.kinds.map((k) => k.kind).toSorted(), data.largest.map((s) => s.session_id)]).toEqual([[["big", 1]], ["codex"], ["prompt", "reply"], ["c"]]);
		expect(text).toMatch(/Projects\n +2 kB +80% {2}big, 1 session\n/);
	} finally { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); }
}, 30_000);
test("sizes are short", () => { expect([0, 1, 1500, 2_340_000, 5_000_000_000].map(size)).toEqual(["0 kB", "1 kB", "2 kB", "2.3 MB", "5.0 GB"]); });
