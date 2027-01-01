/**
 * The real programs together, as a user runs them: API process, ingester, MCP server over stdio, and command line.
 * Runs on the built-in database and, when TEST_DATABASE_URL is set, on a Postgres server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";
import { connect } from "../server/db";
import { freePort, url } from "./databases";

const root = resolve(import.meta.dir, "..");
const TOKEN = "end-to-end";

describe.each(url ? ["built-in database", "Postgres"] : ["built-in database"])("end to end on %s", (kind) => {
	const word = `word${crypto.randomUUID().slice(0, 8)}`;
	let home: string, env: Record<string, string>, api: ReturnType<typeof Bun.spawn>;

	const run = async (args: string[], stdin = "") => {
		const proc = Bun.spawn([process.execPath, ...args], { cwd: root, env, stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};

	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), "xm-e2e-"));
		if (kind === "Postgres") { // test files run in any order, and others leave rows in this database
			const sql = connect(url!);
			await sql`DROP SCHEMA IF EXISTS xm CASCADE`;
			await sql.close();
		}
		const port = await freePort();
		env = { ...process.env as Record<string, string>, HOME: home, XM_URL: `http://127.0.0.1:${port}`, XM_TOKEN: TOKEN };
		delete env.CLAUDE_CONFIG_DIR;
		delete env.CODEX_HOME;
		delete env.INTERPRETER_HOME;
		delete env.COPILOT_HOME;
		delete env.CLINE_DIR;
		delete env.CLINE_DATA_DIR;
		delete env.CLINE_SESSION_DATA_DIR;
		delete env.CODEBUDDY_CONFIG_DIR;
		delete env.FACTORY_HOME_OVERRIDE;
		delete env.CRUSH_GLOBAL_CONFIG;
		delete env.CRUSH_GLOBAL_DATA;
		delete env.GOOSE_PATH_ROOT;
		delete env.OPENHANDS_PERSISTENCE_DIR;
		delete env.OPENHANDS_CONVERSATIONS_DIR;
		delete env.QWEN_HOME;
		delete env.KIMI_CODE_HOME;
		delete env.VIBE_HOME;
		delete env.OPENCLAW_STATE_DIR;
		delete env.OPENCLAW_HOME;
		delete env.PI_CODING_AGENT_DIR;
		delete env.PI_CONFIG_DIR;
		delete env.LETTA_CONFIG_DIR;
		delete env.GROK_HOME;
		delete env.NANOCODER_CONFIG_DIR;
		delete env.NANOCODER_DATA_DIR;
		delete env.XDG_DATA_HOME;
		delete env.XUM_ROOT;
		delete env.MUX_ROOT;
		delete env.LETTA_LOCAL_BACKEND_DIR;
		delete env.PI_CODING_AGENT_SESSION_DIR;
		delete env.QWEN_RUNTIME_DIR;
		const [command, extra] = kind === "Postgres" ? ["server/main.ts", { DATABASE_URL: url!, XM_PORT: String(port) }] : ["cli/main.ts", {}];
		api = Bun.spawn([process.execPath, command, ...(kind === "Postgres" ? [] : ["serve"])], { cwd: root, stdout: "ignore", stderr: "inherit", env: { ...env, ...extra } });
		for (let i = 0; i < 200; i++) {
			if (await fetch(`${env.XM_URL}/health`).then((r) => r.ok, () => false)) return;
			await Bun.sleep(100);
		}
		throw new Error("the memory API did not start in 20 s");
	}, 25_000);
	afterAll(async () => { api?.kill(); await api?.exited; await rm(home, { recursive: true, force: true }); });

	test("a transcript is ingested, then found by the MCP server and the command line", async () => {
		const transcript = join(home, ".claude/projects/p/s.jsonl");
		await Bun.write(transcript, `${JSON.stringify({ type: "user", uuid: word, sessionId: `s-${word}`, timestamp: new Date().toISOString(),
			cwd: "/home/u/e2e/x", message: { content: `please remember ${word}` } })}\n${JSON.stringify({ type: "assistant", uuid: `${word}-a`, sessionId: `s-${word}`,
			timestamp: new Date().toISOString(), cwd: "/home/u/e2e/x", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: `/home/u/e2e/x/server/${word}.ts` } }] } })}\n`);
		expect(await run(["client/ingest.ts", "--all"])).toMatchObject({ code: 0, out: expect.stringContaining("ingested 2 events") });

		const request = (id: number, method: string, params: object) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
		const { out } = await run(["mcp/server.ts"], [
			request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
			JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
			request(2, "tools/list", {}),
			request(3, "tools/call", { name: "search", arguments: { query: word, project: "e2e" } }),
		].join("\n"));
		const [init, list, search] = out.trim().split("\n").map((line) => JSON.parse(line).result);
		expect(init.serverInfo.version).toBe(version);
		expect(list.tools).toHaveLength(13);
		expect(JSON.parse(search.content[0].text).results[0].session_id).toBe(`s-${word}`);

		expect((await run(["cli/main.ts", "search", word, "--project", "*"])).out).toContain(`session s-${word}`);
		expect((await run(["cli/main.ts", "file", `server/${word}.ts`, "--project", "e2e"])).out).toContain(`changed it 1 time\n  please remember ${word}\n`);
		expect((await run(["cli/main.ts", "recap"])).out).toContain(`please remember ${word}`);
		expect((await run(["cli/main.ts", "doctor"])).code).toBe(0);
	}, 20_000);

	test("Codex sessions, and turns of Gemini, Cursor and opencode, are stored, and come back as context in each tool's own format", async () => {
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
		await hook("stop", "opencode", { session_id: `oc${word}`, messages: [{ info: { role: "user", time: { created: Date.now() } }, parts: [{ id: `prt_${word}`, type: "text", text: `opencode question ${word}` }] }] });
		for (let i = 0; i < 50 && !found.includes(`oc${word}`); i++) {
			await Bun.sleep(100);
			found = (await run(["cli/main.ts", "search", word, "--project", "multi"])).out;
		}
		expect(found).toContain(`(opencode)  multi  prompt\n  opencode question ${word}\n`);
		const cursor = { cwd: undefined, conversation_id: `cur${word}`, generation_id: "g", workspace_roots: ["/home/u/multi"] };
		expect((await hook("stop", "cursor", { ...cursor, hook_event_name: "beforeSubmitPrompt", prompt: `cursor question ${word}` })).out).toBe("{}\n");
		for (let i = 0; i < 50 && !found.includes(`cur${word}`); i++) {
			await Bun.sleep(100);
			found = (await run(["cli/main.ts", "search", word, "--project", "multi"])).out;
		}
		expect(found).toContain(`(cursor)  multi  prompt\n  cursor question ${word}\n`);
		expect(JSON.parse((await hook("session-start", "cursor", cursor)).out).additional_context).toContain(`cursor question ${word}`);
		expect(found).toContain(`(gemini)  multi  prompt\n  gemini question ${word}\n`);

		expect((await hook("session-start", "codex", {})).out).toStartWith("# extra-memory: recent work in multi");
		const context = JSON.parse((await hook("session-start", "gemini", { hook_event_name: "SessionStart" })).out);
		expect(context.hookSpecificOutput).toMatchObject({ hookEventName: "SessionStart", additionalContext: expect.stringContaining(`codex question ${word}`) });
		expect((await hook("stop", "codex", {})).out).toBe("{}\n");
		expect((await hook("session-start", "codex", { cwd: "/home/u/empty" })).out).toBe("");
	}, 20_000);

	test("Copilot CLI's Stop hook stores its session, and its other hooks answer in JSON", async () => {
		const session = `copilot${word}`, transcript = join(home, `.copilot/session-state/${session}/events.jsonl`);
		const line = (type: string, data: object) => JSON.stringify({ type, data, id: crypto.randomUUID(), timestamp: new Date().toISOString() });
		await Bun.write(transcript, `${[line("session.start", { sessionId: session, context: { cwd: "/home/u/pilot" } }),
			line("user.message", { content: `copilot question ${word}` }),
			line("assistant.message", { content: "copilot answer", toolRequests: [{ name: "bash", arguments: { command: "ls" } }] })].join("\n")}\n`);
		const hook = (mode: string) => run(["client/hook.ts", mode, "--client", "copilot"], JSON.stringify({ cwd: "/home/u/pilot", session_id: session, transcript_path: transcript }));
		expect((await hook("session-start")).out).toBe("{}\n");
		expect((await hook("stop")).out).toBe("{}\n");
		let found = "";
		for (let i = 0; i < 50 && !found.includes(session); i++) { // the hook sends in the background
			await Bun.sleep(100);
			found = (await run(["cli/main.ts", "search", word, "--project", "pilot"])).out;
		}
		expect(found).toContain(`(copilot)  pilot  prompt\n  copilot question ${word}\n`);
		expect(JSON.parse((await hook("session-start")).out).additionalContext).toContain(`copilot question ${word}`);
	}, 20_000);

	test("a folder can be named as one that holds projects, from any machine", async () => {
		const line = JSON.stringify({ type: "user", uuid: `n${word}`, sessionId: `n-${word}`, timestamp: new Date().toISOString(),
			cwd: "/home/other/Code/me/shop", message: { content: `nested ${word}` } });
		await Bun.write(join(home, ".claude/projects/n/n.jsonl"), `${line}\n`);
		await run(["client/ingest.ts", "--since-days", "1"]);
		const cli = (...args: string[]) => run(["cli/main.ts", ...args]);
		expect((await cli("search", `nested ${word}`, "--project", "Code")).out).toContain("  Code  ");
		expect(await cli("projects", "add", "/srv/x")).toMatchObject({ code: 2, err: expect.stringContaining("not a folder inside your home folder") });
		expect((await cli("projects", "add", "/home/u/Code/me")).out).toContain("Moved 1 stored sessions (1 events)");
		expect((await cli("search", `nested ${word}`, "--project", "shop")).out).toContain("  shop  ");
		expect((await cli("projects")).out).toContain("  ~/Code/me\n");
		expect((await cli("projects", "remove", "/home/u/Code/me")).code).toBe(0);
		expect(await cli("projects", "remove", "/home/u/Code/me")).toMatchObject({ code: 2 });
		expect((await cli("projects")).out).toMatch(/ {2}Code: 1 sessions/);
	}, 20_000);
});
