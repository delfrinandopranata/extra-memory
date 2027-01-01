import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disconnected, setDisconnected } from "../client/disconnected";
import { CLIENTS } from "./install";
import { PARTS, withoutCommented, withoutHooks, withoutTables, withoutYaml } from "./uninstall";

const OURS = '"$HOME/.bun/bin/bun" "$HOME/extra-memory/client/hook.ts" stop --client codex';
const goose = (text: string, file: string) => withoutYaml(text, file, undefined, "extensions");
const cut = (text: string) => withoutCommented(text, "servers", "f");

test("every tool that can be connected can be disconnected", () => {
	expect(Object.keys(PARTS).sort()).toEqual(Object.keys(CLIENTS).sort());
});
test("only our hooks go, also those of a moved repository", () => {
	const set = { hooks: { Stop: "stop" as const }, client: "codex" as const, timeout: 5 }, other = { type: "command", command: "./x.sh" };
	expect(withoutHooks({ model: "m", hooks: { Stop: [{ hooks: [other, { type: "command", command: OURS }] }], SessionStart: [{ hooks: [{ command: OURS }] }], Empty: [] } }, set))
		.toEqual({ model: "m", hooks: { Stop: [{ hooks: [other] }], Empty: [] } });
	expect(withoutHooks({ hooks: { Stop: [{ hooks: [{ command: OURS }] }] } }, set)).toEqual({});
	const mine = { hooks: { Stop: [{ hooks: [other] }] } };
	expect(withoutHooks(mine, set)).toBe(mine);
	expect(withoutHooks({ Stop: [{ hooks: [{ command: OURS }] }], pre_tool_use: [{ hooks: [other] }] } as any, { ...set, bare: true })).toEqual({ pre_tool_use: [{ hooks: [other] }] } as any);
});
test("a file with comments loses only our entry", () => {
	expect(cut('{\n  // a\n  "servers": {\n    "extra-memory": {"command": "b", "args": ["}", ","]},\n    "x": 1 // x\n  }\n}\n')).toBe('{\n  // a\n  "servers": {\n    "x": 1 // x\n  }\n}\n');
	expect(cut('{"servers": {\n    "x": 1, // x\n    "extra-memory": {"a": 1}\n  }}')).toBe('{"servers": {\n    "x": 1 // x\n  }}');
	expect(cut('{"servers": {"x": 1, "claude-extra-mem": {"a": {"extra-memory": 2}}, "extra-memory": {},}}')).toBe('{"servers": {"x": 1,}}');
	expect(cut('{"servers": {"extra-memory": "s"}}')).toBe('{"servers": {}}');
	const none = '{"extra-memory": 1, "other": {"servers": {"extra-memory": 1}}}';
	expect(cut(none)).toBe(none);
	expect(() => cut("{")).toThrow("by hand");
});
test("a TOML file loses only our tables, also those below the server", () => {
	const mine = '# top\nmodel = "m"\nlist = [\n  [1],\n]\n\n[mcp_servers.other]\ncommand = "o"\n', ours = '\n[mcp_servers.extra-memory]\ncommand = "b"\nargs = [\n  "s",\n]\n\n[mcp_servers.extra-memory.tools.search]\napproval_mode = "approve"\n';
	expect(withoutTables(mine + ours, "f", false, true)).toBe(mine);
	expect(withoutTables(`${ours}\n# about b\n[b]\nx = 1\n`, "f", false, true)).toBe("\n# about b\n[b]\nx = 1\n");
	expect(withoutTables(`[[hooks]]\nevent = "Stop"\ncommand = ${JSON.stringify(OURS)}\n\n[[hooks]]\ncommand = "x"\n`, "f", true, false, "codex")).toBe('[[hooks]]\ncommand = "x"\n');
	expect(withoutTables(mine, "f", true, true)).toBe(mine);
	const trust = '[hooks.state."/h/hooks.json:stop:0:0"]\ntrusted_hash = "sha256:a"\n'; // Codex
	expect(withoutTables(trust + ours, "f", false, true)).toBe(trust);
	expect(() => withoutTables('mcp_servers = { extra-memory = { command = "b" } }\n', "f", false, true)).toThrow("by hand");
});
test("goose's settings lose only our extension", () => {
	const ours = "  extra-memory:\n    cmd: b\n    args:\n    - s\n";
	expect(goose(`A: 1 # a\nextensions:\n  x:\n    cmd: y\n${ours}B: 2\n`, "f")).toBe("A: 1 # a\nextensions:\n  x:\n    cmd: y\nB: 2\n");
	expect(goose(`extensions:\n${ours}`, "f")).toBe("extensions: {}\n");
	expect(goose("A: 1\n", "f")).toBe("A: 1\n");
});

async function inHome(use: (home: string, run: (script: string, ...args: string[]) => Promise<{ out: string; err: string; code: number }>) => Promise<void>) {
	const home = await mkdtemp(join(tmpdir(), "xm-uninstall-"));
	const run = async (script: string, ...args: string[]) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", script), ...args], { stdout: "pipe", stderr: "pipe", env: { HOME: home, PATH: "/usr/bin:/bin", XM_URL: "http://127.0.0.1:9", XM_TOKEN: "t" } });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	try { await use(home, run); } finally { await rm(home, { recursive: true, force: true }); }
}
test("VS Code and Copilot CLI share their hooks, so these stay until both are disconnected", () => inHome(async (home, run) => {
	const hooks = () => Bun.file(join(home, ".copilot/hooks/extra-memory.json")), list = () => Bun.file(join(home, ".extra-memory/disconnected.json"));
	await run("cli/main.ts", "install", "copilot", "vscode");
	expect((await run("cli/main.ts", "uninstall", "vscode")).out).toContain("these stay. To stop both: extra-memory uninstall vscode copilot");
	expect([await hooks().exists(), await list().exists()]).toEqual([true, false]);
	expect((await run("cli/main.ts", "uninstall", "copilot")).code).toBe(0);
	expect([await hooks().exists(), await list().json()]).toEqual([false, ["copilot", "vscode"]]);
}));
test("sessions of a disconnected tool are not stored", () => inHome(async (home, run) => {
	await Bun.write(join(home, ".codex/sessions/2026/01/01/rollout-2026-01-01T00-00-00-019b0000-0000-7000-8000-000000000001.jsonl"),
		`${JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "session_meta", payload: { id: "019b0000-0000-7000-8000-000000000001", cwd: "/p" } })}\n${JSON.stringify({ timestamp: "2026-01-01T00:00:01Z", type: "event_msg", payload: { type: "user_message", message: "hello there" } })}\n`);
	expect((await run("client/ingest.ts", "--all")).out).toContain("from 1 files");
	await run("cli/main.ts", "uninstall", "codex");
	expect((await run("client/ingest.ts", "--all")).out).toContain("from 0 files");
	await Bun.write(join(home, ".extra-memory/disconnected.json"), "{");
	expect((await run("client/ingest.ts", "--all")).err).toContain("is damaged");
}));
test("the list of disconnected tools", () => inHome(async (home) => {
	const file = join(home, "state/disconnected.json");
	expect(disconnected(file)).toEqual([]);
	await setDisconnected(["b", "a", "b"], file);
	expect(disconnected(file)).toEqual(["a", "b"]);
	await setDisconnected([], file);
	expect(await Bun.file(file).exists()).toBe(false);
}));
