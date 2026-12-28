/** The memory as its own process, stopped and started again on the same folder, with made-up text only. */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort } from "./databases";

const root = resolve(import.meta.dir, "..");

test("a restarted memory still has what was stored, and does not bring back what was deleted", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-restart-"));
	const url = `http://127.0.0.1:${await freePort()}`;
	const env = { ...process.env, HOME: home, XM_URL: url, XM_TOKEN: "restart", XM_BACKUP_DIR: join(home, "backups") };
	let memory: ReturnType<typeof Bun.spawn> | undefined;
	const stop = async () => { memory?.kill(); await memory?.exited; };
	const start = async () => {
		await stop();
		memory = Bun.spawn([process.execPath, "cli/main.ts", "serve"], { cwd: root, env, stdout: "ignore", stderr: "inherit" });
		for (let i = 0; i < 200; i++) {
			if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) return;
			await Bun.sleep(100);
		}
		throw new Error("the memory did not start in 20 s");
	};
	const cli = async (...args: string[]) => {
		const proc = Bun.spawn([process.execPath, "cli/main.ts", ...args], { cwd: root, env, stdout: "pipe", stderr: "inherit" });
		const out = await new Response(proc.stdout).text();
		expect(await proc.exited).toBe(0);
		return out;
	};
	const store = async () => (await fetch(`${url}/x/ingest`, { method: "POST", headers: { Authorization: "Bearer restart" }, body: JSON.stringify({ events: [
		{ uuid: "r1", session_id: "restart-session", ts: "2026-01-01T00:00:00Z", kind: "prompt", text: "made-up marzipan", project: "p", machine: "m" }] }) })).json();
	try {
		await start();
		expect(await store()).toEqual({ inserted: 1 });
		await start();
		expect(await cli("search", "marzipan", "--project", "p")).toContain("session restart-session");
		await cli("delete", "restart-session", "--force");
		await start();
		expect(await store()).toEqual({ inserted: 0 });
		expect(await cli("search", "marzipan", "--project", "p")).toContain("No matches");
	} finally {
		await stop();
		await rm(home, { recursive: true, force: true });
	}
}, 90_000);
