import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let home: string, down = false;
const bodies: any[] = [];
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
	bodies.push(await req.json());
	if (down) return Response.json({ error: "broken" }, { status: 500 });
	return Response.json({ results: [{ uuid: "e1", session_id: "s1", ts: "2026-01-01T10:20:00Z", kind: "prompt", tool: null, text: "the tunnel hits a timeout", machine: "mac" }] });
} });
beforeAll(async () => { home = await mkdtemp(join(tmpdir(), "xm-recall-")); });
afterAll(async () => { await server.stop(true); await rm(home, { recursive: true }); });

async function run(script: string, args: string[], stdin = "") {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", script), ...args], { stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe",
		env: { ...process.env, HOME: home, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" } });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
}
const cli = (...args: string[]) => run("cli/main.ts", ["recall", ...args]);
const hook = () => run("client/hook.ts", ["prompt"], JSON.stringify({ prompt: "why does the tunnel hit a timeout", cwd: "/w/shop", session_id: "own" }));

test("shows the words and the sessions, the same that the hook gives", async () => {
	const { out, code } = await cli("why does the tunnel hit a timeout", "-p", "shop");
	expect(code).toBe(0);
	expect(out).toStartWith("Searched for: timeout, tunnel\n\n# extra-memory: past work matching");
	expect(bodies.at(-1)).toEqual({ query: '"timeout" "tunnel"', project: "shop", limit: 20, suggest: false });
	const shown = (await hook()).out.trim();
	expect(shown).toContain("session s1, event e1");
	expect(out).toContain(shown);
});
test("a prompt that says too little is not searched for", async () => {
	const before = bodies.length;
	expect((await cli("fix it")).out).toContain("at least two distinctive words");
	expect(bodies.length).toBe(before);
});
test("--off stops the hook, --on starts it again, and the command always shows", async () => {
	expect((await cli("--off")).out).toContain("bring up nothing");
	const before = bodies.length;
	expect(await hook()).toMatchObject({ out: "", code: 0 });
	expect(bodies.length).toBe(before);
	expect(JSON.parse((await cli("--json")).out)).toEqual({ on: false });
	const { out } = await cli("tunnel timeout");
	expect(out).toContain("session s1");
	expect(out).toContain("bring up nothing on this machine");
	expect((await cli("--on")).out).toContain("bring up matching");
	expect((await hook()).out).toContain("session s1");
});
test("a failed search is an error here, and silent in the hook", async () => {
	down = true;
	try {
		expect((await cli("tunnel timeout")).code).toBe(1);
		expect(await hook()).toMatchObject({ out: "", err: "", code: 0 });
	} finally { down = false; }
});
test("wrong use", async () => {
	for (const args of [["--on", "--off"], ["--off", "tunnel"], ["-p", "shop"]]) expect((await cli(...args)).code).toBe(2);
});
