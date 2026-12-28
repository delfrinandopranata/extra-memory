/**
 * The real programs together, as a user runs them: API process, ingester, MCP server over stdio, and command line.
 * Runs before every release. Needs TEST_DATABASE_URL, like the other API tests.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

const url = process.env.TEST_DATABASE_URL;
const root = resolve(import.meta.dir, "..");
const TOKEN = "end-to-end";

async function freePort(): Promise<number> {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
	const { port } = server;
	await server.stop(true);
	return port!;
}

describe.skipIf(!url)("end to end", () => {
	const word = `word${crypto.randomUUID().slice(0, 8)}`;
	let home: string, env: Record<string, string>, api: ReturnType<typeof Bun.spawn>;

	const run = async (args: string[], stdin = "") => {
		const proc = Bun.spawn([process.execPath, ...args], { cwd: root, env, stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};

	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), "xm-e2e-"));
		const port = await freePort();
		env = { ...process.env as Record<string, string>, HOME: home, XM_URL: `http://127.0.0.1:${port}`, XM_TOKEN: TOKEN };
		delete env.CLAUDE_CONFIG_DIR;
		delete env.CODEX_HOME;
		api = Bun.spawn([process.execPath, "server/main.ts"], { cwd: root, stdout: "ignore", stderr: "inherit", env: { ...env, DATABASE_URL: url!,
			XM_PORT: String(port) } });
		for (let i = 0; i < 100; i++) {
			if (await fetch(`${env.XM_URL}/health`).then((r) => r.ok, () => false)) return;
			await Bun.sleep(100);
		}
		throw new Error("the memory API did not start in 10 s");
	}, 15_000);
	afterAll(async () => { api?.kill(); await api?.exited; await rm(home, { recursive: true, force: true }); });

	test("a transcript is ingested, then found by the MCP server and the command line", async () => {
		const transcript = join(home, ".claude/projects/p/s.jsonl");
		await Bun.write(transcript, `${JSON.stringify({ type: "user", uuid: word, sessionId: `s-${word}`, timestamp: new Date().toISOString(),
			cwd: "/home/u/e2e/x", message: { content: `please remember ${word}` } })}\n`);
		expect(await run(["client/ingest.ts", "--all"])).toMatchObject({ code: 0, out: expect.stringContaining("ingested 1 events") });

		const request = (id: number, method: string, params: object) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
		const { out } = await run(["mcp/server.ts"], [
			request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
			JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
			request(2, "tools/list", {}),
			request(3, "tools/call", { name: "search", arguments: { query: word, project: "e2e" } }),
		].join("\n"));
		const [init, list, search] = out.trim().split("\n").map((line) => JSON.parse(line).result);
		expect(init.serverInfo.version).toBe(version);
		expect(list.tools).toHaveLength(8);
		expect(JSON.parse(search.content[0].text).results[0].session_id).toBe(`s-${word}`);

		expect((await run(["cli/main.ts", "search", word, "--project", "*"])).out).toContain(`session s-${word}`);
		expect((await run(["cli/main.ts", "doctor"])).code).toBe(0);
	}, 20_000);

	test("Codex sessions and Gemini turns are stored, and come back as context in each tool's own format", async () => {
		const [codex, gemini] = [`codex${word}`, `gemini${word}`];
		const line = (type: string, payload: object) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload });
		await Bun.write(join(home, `.codex/sessions/2026/01/01/rollout-${word}.jsonl`), `${[
			line("session_meta", { id: codex, cwd: "/home/u/multi", source: "cli" }),
			line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }] }),
			line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: `codex question ${word}` }] }),
			line("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "codex answer" }] })].join("\n")}\n`);
		expect((await run(["client/ingest.ts", "--since-days", "1"])).code).toBe(0);

		const hook = (mode: string, client: string, input: object) => run(["client/hook.ts", mode, "--client", client], JSON.stringify({ cwd: "/home/u/multi", ...input }));
		expect((await hook("stop", "gemini", { session_id: gemini, timestamp: new Date().toISOString(),
			prompt: `<hook_context>old</hook_context>\n\ngemini question ${word}`, prompt_response: "gemini answer" })).out).toBe("{}\n");
		let found = "";
		for (let i = 0; i < 50 && !found.includes(gemini); i++) { // the hook sends in the background
			await Bun.sleep(100);
			found = (await run(["cli/main.ts", "search", word, "--project", "multi"])).out;
		}
		expect(found).toContain(`(codex)  multi  prompt\n  codex question ${word}\n`);
		expect(found).toContain(`(gemini)  multi  prompt\n  gemini question ${word}\n`);

		expect((await hook("session-start", "codex", {})).out).toStartWith("# extra-memory: recent work in multi");
		const context = JSON.parse((await hook("session-start", "gemini", { hook_event_name: "SessionStart" })).out);
		expect(context.hookSpecificOutput).toMatchObject({ hookEventName: "SessionStart", additionalContext: expect.stringContaining(`codex question ${word}`) });
		expect((await hook("stop", "codex", {})).out).toBe("{}\n");
		expect((await hook("session-start", "codex", { cwd: "/home/u/empty" })).out).toBe("");
	}, 20_000);
});
