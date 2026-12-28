import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requirePackage } from "./demo";

let root: string, home: string, tmp: string, requests = 0;
/** Stands in for the memory of this machine, which the demo must leave alone. */
const memory = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => { requests++; return Response.json({}); } });
beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "xm-demo-test-"));
	[home, tmp] = [join(root, "home"), join(root, "tmp")];
	await mkdir(home);
	await mkdir(tmp);
});
afterAll(async () => { await memory.stop(true); await rm(root, { recursive: true, force: true }); });

const start = (...args: string[]) => Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "demo", ...args], { stdout: "pipe", stderr: "pipe",
	env: { ...process.env, HOME: home, TMPDIR: tmp, XM_URL: `http://127.0.0.1:${memory.port}`, XM_TOKEN: "real",
		BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" } }); // Bun itself keeps compiled files in ~/.bun, for every script
const nothingLeft = async () => {
	expect(await readdir(tmp)).toEqual([]);
	expect(await readdir(home)).toEqual([]);
	expect(requests).toBe(0);
};

test("the demo saves, restarts, finds and removes, and leaves this machine as it was", async () => {
	const proc = start("--json");
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	expect({ err, code }).toEqual({ err: "", code: 0 });
	const { ok, steps, folder } = JSON.parse(out);
	expect(ok).toBe(true);
	expect(steps.map((s: { step: string }) => s.step)).toEqual(["Save", "Restart", "Find", "Remove", "Stay removed", "Clean up"]);
	expect(folder).toStartWith(join(tmp, "extra-memory-demo-"));
	await nothingLeft();
}, 30_000);

test.each(["SIGINT", "SIGTERM"] as const)("a demo stopped by %s removes its folder", async (signal) => {
	const proc = start();
	for (let i = 0; i < 1000 && (await readdir(tmp)).length === 0; i++) await Bun.sleep(5);
	expect(await readdir(tmp)).toHaveLength(1);
	await Bun.sleep(300); // into its work with the database
	proc.kill(signal);
	expect(await proc.exited).toBe(130);
	await nothingLeft();
}, 30_000);

test("without the database package it says what to run, and downloads nothing", () => {
	expect(() => requirePackage(join(root, "missing"))).toThrow("bun install --production --frozen-lockfile");
});
