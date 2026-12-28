import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmod, lstat, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shellPath, withHooks } from "./install";

const SET = { hooks: { SessionStart: "session-start", UserPromptSubmit: "prompt", Stop: "stop" }, timeout: 5 } as const;
const command = (event: string, s: any) => s.hooks[event].flatMap((g: any) => g.hooks.map((h: any) => h.command));

test("shellPath keeps paths portable and safe to paste", () => {
	expect(shellPath("/home/u/a b/x.ts", "/home/u")).toBe('"$HOME/a b/x.ts"');
	expect(shellPath('/opt/a"$b', "/home/u")).toBe('"/opt/a\\"\\$b"');
});
test("adds missing hooks, moves old ones, drops copies, keeps other hooks", () => {
	const old = { model: "x", hooks: {
		Stop: [{ hooks: [{ type: "command", command: "bun /else/client/hook.ts stop" }, { type: "command", timeout: 9, command: '"$HOME/.bun/bin/bun" "$HOME/old/claude-extra-mem/client/hook.ts" stop' }] },
			{ hooks: [{ type: "command", command: "bun /copy/extra-memory/client/hook.ts stop" }] }],
	} };
	const { settings, changed } = withHooks(old, SET, "/home/u/.bun/bin/bun", "/home/u/new", "/home/u");
	expect(changed).toEqual(["SessionStart", "UserPromptSubmit", "Stop"]);
	expect(settings.model).toBe("x");
	expect(command("Stop", settings)).toEqual(["bun /else/client/hook.ts stop", '"$HOME/.bun/bin/bun" "$HOME/new/client/hook.ts" stop']);
	expect(settings.hooks?.Stop[0].hooks?.[1].timeout).toBe(9);
	expect(withHooks(settings, SET, "/home/u/.bun/bin/bun", "/home/u/new", "/home/u").changed).toEqual([]);
});

test("other clients get their own flag, and a hook of another client is not mistaken for theirs", () => {
	const { settings } = withHooks({}, { ...SET, client: "codex" }, "/b/bun", "/r/extra-memory", "/home/u");
	expect(command("Stop", settings)).toEqual(['"/b/bun" "/r/extra-memory/client/hook.ts" stop --client codex']);
	expect(withHooks(settings, { ...SET, client: "codex" }, "/b/bun", "/moved/extra-memory", "/home/u").changed).toHaveLength(3);
});

let dir: string;
const file = (path: string) => Bun.file(join(dir, path));
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-install-"));
	for (const name of ["claude", "codex", "code"]) {
		await Bun.write(join(dir, "bin", name), `#!/bin/sh\necho "${name} $@" >> "${dir}/calls"\n`);
		await chmod(join(dir, "bin", name), 0o755);
	}
});
afterAll(() => rm(dir, { recursive: true, force: true }));
const run = async (args: string[], env: Record<string, string> = {}) => {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), "install", ...args], { stdout: "pipe", stderr: "pipe",
		env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: "", CODEX_HOME: "", XDG_CONFIG_HOME: "", PATH: `${dir}/bin:/usr/bin:/bin`, ...env } });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
};

test("Claude Code: installs through a linked settings.json, with a backup, and without client.json", async () => {
	const real = join(dir, "real.json"), config = join(dir, "a"), env = { CLAUDE_CONFIG_DIR: config };
	const before = '{"model":"x"}';
	await Bun.write(real, before);
	await chmod(real, 0o600);
	await Bun.write(join(config, "keep"), "");
	await symlink(real, join(config, "settings.json"));
	expect((await run(["claude-code", "--dry-run"], env)).out).toContain("would change");
	expect(await Bun.file(real).text()).toBe(before);
	expect(await run(["claude-code"], env)).toMatchObject({ code: 0, err: "" });
	expect((await lstat(join(config, "settings.json"))).isSymbolicLink()).toBe(true);
	expect((await stat(real)).mode & 0o777).toBe(0o600);
	expect(Object.keys((await Bun.file(real).json()).hooks)).toEqual(["SessionStart", "UserPromptSubmit", "Stop"]);
	expect(await Bun.file(`${real}.bak-extra-memory`).text()).toBe(before);
	const calls = await file("calls").text();
	expect(calls).toContain("claude mcp remove --scope user claude-extra-mem\n");
	expect(calls).toContain("claude mcp add --scope user extra-memory --");
	expect((await run(["claude-code"], env)).out).toContain("already right");
});
test("without names, every tool that is found is connected, and other settings stay", async () => {
	await Bun.write(file(".gemini/settings.json"), '{"theme":"x","mcpServers":{"other":{"command":"o"},"claude-extra-mem":{"command":"old"}}}');
	await Bun.write(file(".cursor/keep"), "");
	await Bun.write(file(".config/opencode/keep"), "");
	expect(await run([])).toMatchObject({ code: 0, err: "" });
	const gemini = await file(".gemini/settings.json").json();
	expect(gemini.theme).toBe("x");
	expect(Object.keys(gemini.mcpServers)).toEqual(["other", "extra-memory"]);
	expect(gemini.hooks.AfterAgent[0].hooks[0]).toMatchObject({ timeout: 5000, command: expect.stringContaining("stop --client gemini") });
	expect((await file(".codex/hooks.json").json()).hooks.Stop[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("stop --client codex") });
	expect((await file(".cursor/mcp.json").json()).mcpServers["extra-memory"].args[0]).toEndWith("mcp/server.ts");
	expect((await file(".config/opencode/opencode.json").json()).mcp["extra-memory"]).toMatchObject({ type: "local", enabled: true });
	expect(await file("calls").text()).toContain('code --add-mcp {"name":"extra-memory","type":"stdio"');
});
test("a broken file is left alone, the other tools are still connected, and the exit code is 1", async () => {
	await Bun.write(file("b/settings.json"), "{ not json");
	const { code, out } = await run(["claude-code", "cursor"], { CLAUDE_CONFIG_DIR: join(dir, "b") });
	expect(code).toBe(1);
	expect(out).toContain("Claude Code: failed\n");
	expect(out).toContain("not valid JSON");
	expect(out).toContain("Cursor\n");
	expect(await file("b/settings.json").text()).toBe("{ not json");
});
test("an unknown tool is a usage error", async () => {
	expect(await run(["emacs"])).toMatchObject({ code: 2, err: expect.stringContaining("Known: claude-code") });
});
