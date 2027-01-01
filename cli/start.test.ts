import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderContext } from "../client/hook";

const session = (n: number, text = `prompt ${n}`) => ({ session_id: `s${n}`, machine: "m", account: null, client: "codex", last_ts: "2026-01-01T10:00:00Z", first_prompt: text, last_reply: text });

test("shows the text of a new session, and the setting reaches the hook", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-start-")), asked: string[] = [];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
		const limit = new URL(request.url).searchParams.get("limit")!;
		asked.push(limit);
		return Response.json({ project: "shop", pinned: [], sessions: Array.from({ length: Number(limit) }, (_, n) => session(n)), work_state: [] });
	} });
	const run = async (script: string[], input = "") => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", ...script.slice(0, 2)), ...script.slice(2)], { stdin: new Blob([input]), stdout: "pipe", stderr: "pipe", env: { HOME: home, PATH: "/usr/bin:/bin", XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" } });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	const start = (...args: string[]) => run(["cli", "main.ts", "start", ...args]), hook = async () => (await run(["client", "hook.ts", "session-start"], JSON.stringify({ cwd: "/home/u/shop" }))).out;
	try {
		const shown = JSON.parse((await start("--json")).out);
		expect(shown).toMatchObject({ sessions: 6, project: "shop", characters: shown.text.length });
		expect((await hook()).trim()).toBe(shown.text);
		expect((await start("2")).out).toContain("the 2 newest sessions");
		expect(await hook()).not.toContain("prompt 2");
		expect((await start("off")).out).toContain("get nothing from the memory");
		const before = asked.length;
		expect(await hook()).toBe("");
		expect(asked.length).toBe(before);
		expect((await start()).out).toContain("get nothing from the memory");
		for (const wrong of ["0", "16", "x", "-1"]) expect((await start("--", wrong)).code).toBe(2);
		await start("on");
		await hook();
		expect(asked.at(-1)).toBe("6");
		await Bun.write(join(home, ".extra-memory", "start"), "many");
		await hook();
		expect(asked.at(-1)).toBe("6");
	} finally { await server.stop(true); await rm(home, { recursive: true }); }
}, 30_000);
test("many long sessions do not make the text longer than an AI tool takes", () => {
	const text = renderContext({ project: "shop", pinned: [], sessions: Array.from({ length: 15 }, (_, n) => ({ ...session(n, "long words ".repeat(50)), files: ["a".repeat(100)], files_changed: 3 })), work_state: [] }, 7000);
	expect(text.length).toBeLessThan(7000);
	expect(text.length).toBeGreaterThan(6000);
	expect(text).toEndWith("then session for one session.");
});
