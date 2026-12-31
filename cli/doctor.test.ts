import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("--fix adds missing hooks and stores what waits, --dry-run only says so", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-doctor-")), settings = join(home, ".gemini", "settings.json"), outbox = join(home, ".extra-memory", "outbox");
	const stored: string[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
		const { pathname } = new URL(req.url);
		if (pathname === "/x/ingest") {
			const { events } = await req.json() as { events: { uuid: string }[] };
			stored.push(...events.map((e) => e.uuid));
			return Response.json({ received: events.length, inserted: events.length });
		}
		const client = new URL(req.url).searchParams.get("client");
		return Response.json({ ok: true, sessions: client === "copilot" ? [] : [{ last_ts: client ? "2026-01-01T09:10:00Z" : "2026-01-01T10:20:00Z" }] });
	} });
	const doctor = async (...flags: string[]) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "doctor", ...flags], { stdout: "pipe", stderr: "pipe",
			env: { HOME: home, PATH: "/usr/bin:/bin", XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" } });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	const problems = async () => JSON.parse((await doctor("--json")).out).problems as string[];
	try {
		await Bun.write(settings, '{"theme":"dark"}');
		await Bun.write(join(outbox, "1.json"), JSON.stringify([{ uuid: "e1", session_id: "s", ts: "2026-01-01T10:00:00Z", kind: "prompt", tool: null, text: "hi", project: "p", cwd: null, machine: "m", client: "gemini" }]));
		await utimes(join(outbox, "1.json"), 1, 1);
		expect(await problems()).toHaveLength(2);

		const dry = await doctor("--fix", "--dry-run");
		expect(dry.out).toContain("Would run:\n  extra-memory install gemini\n  bun client/ingest.ts --outbox");
		expect(await Bun.file(settings).text()).toBe('{"theme":"dark"}');
		expect(stored).toEqual([]);

		const fixed = await doctor("--fix");
		expect(fixed.code).toBe(0);
		expect(fixed.out).toContain("Ran:\n  extra-memory install gemini");
		expect(fixed.out).not.toMatch(/Problem:|Failed:/);
		expect(stored).toEqual(["e1"]);
		expect(await readdir(outbox)).toEqual([]);
		expect(await Bun.file(settings).json()).toMatchObject({ theme: "dark", hooks: { BeforeAgent: expect.any(Array) } });
		expect(await problems()).toEqual([]);
		expect((await doctor("--fix")).out).toContain("Nothing to repair from here.");
		expect((await doctor("--dry-run")).code).toBe(2);

		await Bun.write(join(home, ".copilot", "config.json"), "{}");
		const each = await doctor();
		expect(each.out).toContain("  Gemini CLI: 2026-01-01 09:10 UTC\n");
		expect(each.out).toContain("  Copilot CLI: none yet\n");
		expect(JSON.parse((await doctor("--json")).out).last_session_by_client).toMatchObject({ gemini: "2026-01-01T09:10:00Z", copilot: null });
	} finally { await server.stop(true); await rm(home, { recursive: true }); }
}, 30_000);
