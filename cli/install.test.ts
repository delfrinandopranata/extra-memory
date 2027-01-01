import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmod, lstat, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIENTS, type Settings, addToCommented, aiderCommand, shellPath, withAider, withGptme, withHermes, withHooks, withTomlHooks, withYamlServer } from "./install";
import { withoutAider, withoutGptme } from "./uninstall";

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
	for (const name of ["claude", "codex", "code", "openclaw", "vibe"]) {
		await Bun.write(join(dir, "bin", name), `#!/bin/sh\necho "${name} $@" >> "${dir}/calls"\n`);
		await chmod(join(dir, "bin", name), 0o755);
	}
});
afterAll(() => rm(dir, { recursive: true, force: true }));
/** Every file there, without the backups and the log of calls. */
const snapshot = async () => {
	const files: Record<string, string> = {};
	for await (const path of new Bun.Glob("**/*").scan({ cwd: dir, dot: true })) if (!/^(bin|a|\.bun)\/|^(calls|real)|\.bak-|disconnected\.json$/.test(path)) files[path] = await file(path).text();
	return files;
};
const parsed = (path: string, text: string): any => (!text.trim() ? {} : path.endsWith(".toml") ? Bun.TOML.parse(text) : /\.ya?ml$/.test(path) ? Bun.YAML.parse(text) : path.includes(".json") ? Bun.JSONC.parse(text) : text);
/** Without the names of ours, and without the empty objects that are left where they were. */
const bare = (value: any): any => (value === null || typeof value !== "object" || Array.isArray(value) ? value : Object.fromEntries(Object.entries(value)
	.filter(([key]) => key !== "extra-memory" && key !== "claude-extra-mem").map(([key, v]) => [key, bare(v)]).filter(([key, v]) => key !== "version" && !(typeof v === "object" && v !== null && Object.keys(v).length === 0))));
const run = async (args: string[], env: Record<string, string> = {}, command = "install") => {
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), command, ...args], { stdout: "pipe", stderr: "pipe",
		env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: "", CODEX_HOME: "", INTERPRETER_HOME: "", COPILOT_HOME: "", QWEN_HOME: "", CRUSH_GLOBAL_CONFIG: "", GOOSE_PATH_ROOT: "", GPTME_LOGS_HOME: "", DEEPAGENTS_HOME: "", OPENHANDS_PERSISTENCE_DIR: "", OPENHANDS_CONVERSATIONS_DIR: "", CRUSH_GLOBAL_DATA: "", FACTORY_HOME_OVERRIDE: "", CODEBUDDY_CONFIG_DIR: "", CLINE_DIR: "", CLINE_DATA_DIR: "", CLINE_MCP_SETTINGS_PATH: "", KIMI_CODE_HOME: "", VIBE_HOME: "", OPENCLAW_HOME: "", OPENCLAW_STATE_DIR: "", OPENCLAW_CONFIG_PATH: "", PI_CODING_AGENT_DIR: "", PI_CONFIG_DIR: "", LETTA_CONFIG_DIR: "", GROK_HOME: "", HERMES_HOME: "", MASTRA_APP_DATA_DIR: "", MASTRA_DB_PATH: "", LLXPRT_CONFIG_HOME: "", LLXPRT_LOG_HOME: "", XDG_STATE_HOME: "", XUM_ROOT: "", MUX_ROOT: "", NANOCODER_CONFIG_DIR: "", NANOCODER_DATA_DIR: "", XDG_DATA_HOME: "", LETTA_MODS_DIR: "", XDG_CONFIG_HOME: "", PATH: `${dir}/bin:/usr/bin:/bin`, ...env } });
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
	expect(await run(["claude-code"], env)).toMatchObject({ code: 0, err: "Connecting Claude Code ...\n" });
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
	await Bun.write(file(".qwen/settings.json"), '{"model":{"name":"m"}}');
	await Bun.write(file(".kimi-code/config.toml"), '# mine\ndefault_model = "m"\n');
	await Bun.write(file(".vibe/hooks.toml"), '[[hooks]] # mine\nname = "x"\ntype = "pre_agent"\ncommand = "./x.sh"\n');
	await Bun.write(file(".openclaw/openclaw.json"), "{}");
	await Bun.write(file(".pi/agent/mcp.json"), '{"mcpServers":{"other":{"command":"o"}}}');
	await Bun.write(file(".cline/data/settings/cline_mcp_settings.json"), '{"mcpServers":{"other":{"transport":{"type":"stdio","command":"o"}}}}');
	await Bun.write(file(".codebuddy/settings.json"), '{"model":"m"}');
	await Bun.write(file(".factory/settings.json"), '{"model":"m"}');
	await Bun.write(file(".config/crush/crush.json"), '{"options":{"debug":true},"hooks":{"PreToolUse":[{"command":"./x.sh"}]}}');
	await Bun.write(file(".omp/agent/config.yml"), "");
	await Bun.write(file(".letta/settings.json"), "{}");
	await Bun.write(file(".grok/config.toml"), "[models]\ndefault = \"m\" # mine\n");
	await Bun.write(file(".openhands/hooks.json"), '{"pre_tool_use":[{"matcher":"terminal","hooks":[{"command":"./x.sh"}]}]}');
	await Bun.write(file(".openhands/mcp.json"), '{"mcpServers":{"extra-memory":{"command":"old","env":{"XM_URL":"u"}}}}');
	await Bun.write(file(".config/goose/config.yaml"), "GOOSE_MODEL: m # mine\nextensions:\n  developer:\n    enabled: true\n");
	await Bun.write(file(".config/gptme/config.toml"), "# mine\n[user]\nname = \"Me\"\n\n[plugins]\npaths = [\"/p\"] # my own\nenabled = [\"mine\"]\n\n[env]\nMODEL = \"m\"\n");
	await Bun.write(file(".deepagents/hooks.json"), '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"./x.sh"}]}]}}');
	await Bun.write(file(".nanobot/config.json"), '{"agents":{"defaults":{"model":"m"}},"tools":{"exec":{"timeout":9}}}');
	await Bun.write(file(".hermes/config.yaml"), "model: m # mine\nhooks:\n  on_session_end:\n  - command: ./x.sh\nmcp_servers: {}\n");
	await Bun.write(file(".aider.conf.yml"), "# mine\ndark-mode: true\n");
	await Bun.write(file(".mastracode/plugins/plugins.json"), '{"plugins":{"mine":{"enabled":true,"source":"local","specifier":"/p","path":"/p","entry":"a.ts"}},"disabledPlugins":[]}');
	const llxprt = `${process.platform === "darwin" ? "Library/Preferences" : ".config"}/llxprt-code/settings.json`;
	await Bun.write(file(llxprt), '{"ui":{"theme":"x"},"hooksConfig":{"notifications":false}}');
	const nanocoder = process.platform === "darwin" ? "Library/Preferences/nanocoder" : ".config/nanocoder";
	await Bun.write(file(`${nanocoder}/agents.config.json`), '{"nanocoder":{"providers":[{"name":"p"}],"hooks":{"session-end":[{"command":"./x.sh"}]}}}');
	await Bun.write(file(".cursor/keep"), "");
	await Bun.write(file(".config/opencode/keep"), "");
	await Bun.write(file(".config/kilo/kilo.jsonc"), '{\n  // mine\n  "model": "m"\n}\n');
	await Bun.write(file(".copilot/mcp-config.json"), '{"mcpServers":{"other":{"type":"local","command":"o","args":[],"tools":["*"]}}}');
	const zed = '// my settings\n{\n  "theme": "One Dark", // dark\n  "vim_mode": true,\n}\n';
	await Bun.write(file(".config/zed/settings.json"), zed);
	await Bun.write(file(".xum/mcp.jsonc"), '// servers\n{ "servers": { "mine": "run it", }, }\n');
	const desktop = process.platform === "darwin" ? "Library/Application Support/Claude" : ".config/Claude";
	await Bun.write(file(`${desktop}/claude_desktop_config.json`), '{"preferences":{"a":1}}');
	const before = await snapshot();
	expect(await run([])).toMatchObject({ code: 0, err: expect.stringContaining("Connecting VS Code ...") });
	const copilot = await file(".copilot/hooks/extra-memory.json").json();
	expect(copilot.version).toBe(1);
	expect(copilot.hooks.Stop[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("stop --client copilot") });
	expect((await file(".copilot/mcp-config.json").json()).mcpServers).toMatchObject({ other: { command: "o" }, "extra-memory": { type: "local", tools: ["*"] } });
	const zedAfter = await file(".config/zed/settings.json").text();
	expect(await file(".xum/mcp.jsonc").text()).toStartWith("// servers\n");
	expect(Bun.JSONC.parse(await file(".xum/mcp.jsonc").text())).toMatchObject({ servers: { mine: "run it", "extra-memory": { command: expect.stringMatching(/^'.*' '.*mcp\/server\.ts'$/) } } });
	expect(zedAfter).toStartWith("// my settings\n");
	expect(Bun.JSONC.parse(zedAfter)).toMatchObject({ theme: "One Dark", vim_mode: true, context_servers: { "extra-memory": { command: process.execPath } } });
	expect(await file(`${desktop}/claude_desktop_config.json`).json()).toMatchObject({ preferences: { a: 1 }, mcpServers: { "extra-memory": { command: process.execPath } } });
	const gemini = await file(".gemini/settings.json").json();
	expect(gemini.theme).toBe("x");
	expect(Object.keys(gemini.mcpServers)).toEqual(["other", "extra-memory"]);
	expect(gemini.hooks.AfterAgent[0].hooks[0]).toMatchObject({ timeout: 5000, command: expect.stringContaining("stop --client gemini") });
	const qwen = await file(".qwen/settings.json").json();
	expect(qwen).toMatchObject({ model: { name: "m" }, mcpServers: { "extra-memory": { command: process.execPath } } });
	expect(qwen.hooks.UserPromptSubmit[0].hooks[0]).toMatchObject({ timeout: 5000, command: expect.stringContaining("prompt --client qwen") });
	const gptme = await file(".config/gptme/config.toml").text(), gptmePlugin = join(dir, ".config/gptme/plugins/extra_memory");
	expect(gptme).toStartWith(`# mine\n[user]\nname = "Me"\n\n[plugins]\npaths = ["${gptmePlugin}", "/p"] # my own\nenabled = ["extra_memory", "mine"]\n\n[env]\n`);
	expect(Bun.TOML.parse(gptme)).toMatchObject({ env: { MODEL: "m" }, mcp: { enabled: true, servers: [{ name: "extra-memory", command: process.execPath, env: { XM_CLIENT: "gptme" } }] } });
	expect(await Bun.file(join(gptmePlugin, "hooks", "__init__.py")).text()).toContain("client/gptme-plugin.py");
	const deepagents = await file(".deepagents/hooks.json").json();
	expect(deepagents.hooks.Stop.map((g: { hooks: { command: string }[] }) => g.hooks[0]!.command)).toEqual(["./x.sh", expect.stringContaining("stop --client deepagents")]);
	expect((await file(".deepagents/.mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ command: process.execPath, env: { XM_CLIENT: "deepagents", XM_CWD: "${DEEPAGENTS_CODE_SERVER_CWD:-}" } });
	expect(await file(".nanobot/config.json").json()).toMatchObject({ agents: { defaults: { model: "m" } }, tools: { exec: { timeout: 9 }, mcpServers: { "extra-memory": { command: process.execPath, env: { XM_CLIENT: "nanobot" } } } } });
	expect(await file(".nanobot/workspace/skills/extra-memory/SKILL.md").text()).toContain('metadata: {"nanobot":{"always":true}}');
	const mastra = await file(".mastracode/plugins/plugins.json").json();
	expect(mastra.plugins).toMatchObject({ mine: { path: "/p" }, "extra-memory": { enabled: true, source: "local", path: join(dir, ".mastracode/plugins/extra-memory"), entry: "index.ts" } });
	expect((await import(file(".mastracode/plugins/extra-memory/index.ts").name!)).default).toMatchObject({ id: "extra-memory", processors: expect.any(Function) });
	expect((await file(".mastracode/mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ command: process.execPath, env: { XM_CLIENT: "mastracode" } });
	const lx = await file(llxprt).json();
	expect(lx).toMatchObject({ ui: { theme: "x" }, hooksConfig: { notifications: false, enabled: true }, mcpServers: { "extra-memory": { command: process.execPath, env: { XM_CLIENT: "llxprt" } } } });
	expect(lx.hooks.SessionEnd[0].hooks[0]).toMatchObject({ timeout: 5000, command: expect.stringContaining("stop --client llxprt") });
	expect((await run(["llxprt"])).out).toContain("settings.json is already right");
	const kimi = await file(".kimi-code/config.toml").text();
	expect(kimi).toStartWith('# mine\ndefault_model = "m"\n');
	expect(Bun.TOML.parse(kimi)).toMatchObject({ default_model: "m", hooks: [{ event: "SessionStart", timeout: 5 }, { event: "UserPromptSubmit", command: expect.stringContaining("prompt --client kimi") }, { event: "Stop" }] });
	expect((await file(".kimi-code/mcp.json").json()).mcpServers["extra-memory"].command).toBe(process.execPath);
	const vibe = await file(".vibe/hooks.toml").text();
	expect(vibe).toStartWith("[[hooks]] # mine\n");
	expect(Bun.TOML.parse(vibe)).toMatchObject({ hooks: [{ name: "x" }, { name: "extra-memory-session-start", type: "session_start", timeout: 5 },
		{ type: "pre_agent", match: "main", command: expect.stringContaining("prompt --client vibe") }, { type: "notification", match: "turn_*", command: expect.stringContaining("stop --client vibe") }] });
	expect(await file("calls").text()).toMatch(/vibe mcp add extra-memory --transport stdio --command \S+ --arg \S+mcp\/server\.ts\n/);
	expect((await file(".codex/hooks.json").json()).hooks.Stop[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("stop --client codex") });
	expect(await file(".cursor/hooks.json").json()).toMatchObject({ version: 1, hooks: { afterAgentResponse: [{ timeout: 5, command: expect.stringContaining("stop --client cursor") }] } });
	expect((await file(".cursor/mcp.json").json()).mcpServers["extra-memory"].args[0]).toEndWith("mcp/server.ts");
	expect(await file("calls").text()).toMatch(/openclaw mcp add extra-memory --no-probe --command \S+ --arg \S+mcp\/server\.ts\n/);
	const plugin = join(dir, ".extra-memory/openclaw-plugin"), approved = () => Bun.spawnSync([process.execPath, "-e", `console.log((await import(${JSON.stringify(join(import.meta.dir, "../client/openclaw.ts"))})).openclawLinked())`],
		{ env: { PATH: process.env.PATH!, HOME: dir } }).stdout.toString().trim();
	expect((await import(join(plugin, "index.js"))).default).toMatchObject({ id: "extra-memory" });
	expect(await Bun.file(join(plugin, "openclaw.plugin.json")).json()).toMatchObject({ id: "extra-memory", contracts: { conversationAccess: ["read"] } });
	expect(approved()).toBe("false");
	await Bun.write(file(".openclaw/openclaw.json"), JSON.stringify({ plugins: { load: { paths: [plugin] } } }));
	expect(approved()).toBe("true");
	expect(Object.keys((await file(".pi/agent/mcp.json").json()).mcpServers)).toEqual(["other", "extra-memory"]);
	expect((await file(".cline/data/settings/cline_mcp_settings.json").json()).mcpServers).toMatchObject({ other: {}, "extra-memory": { transport: { type: "stdio", command: process.execPath } } });
	expect((await import(file(".cline/plugins/extra-memory.js").name!)).default).toMatchObject({ name: "extra-memory", manifest: { capabilities: ["hooks"] } });
	const codebuddy = await file(".codebuddy/settings.json").json();
	expect(codebuddy.model).toBe("m");
	expect(codebuddy.hooks.UserPromptSubmit[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("prompt --client codebuddy") });
	expect((await file(".codebuddy/.mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ type: "stdio", command: process.execPath });
	const droid = await file(".factory/settings.json").json();
	expect(droid.model).toBe("m");
	expect(droid.hooks.Stop[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("stop --client droid") });
	expect((await file(".factory/mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ type: "stdio", command: process.execPath });
	expect(await file(".config/crush/crush.json").json()).toMatchObject({ options: { debug: true }, mcp: { "extra-memory": { type: "stdio", command: process.execPath } },
		hooks: { PreToolUse: [{ command: "./x.sh" }], TurnEnd: [{ timeout: 5, command: expect.stringContaining("stop --client crush") }] } });
	expect(await file(".openhands/hooks.json").json()).toMatchObject({ pre_tool_use: [{ matcher: "terminal" }], UserPromptSubmit: [{ hooks: [{ timeout: 5, command: expect.stringContaining("prompt --client openhands") }] }], Stop: [{}] });
	expect((await file(".openhands/mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ command: process.execPath, env: { XM_URL: "u", XM_CLIENT: "openhands" } });
	const goose = await file(".config/goose/config.yaml").text();
	expect(goose).toStartWith("GOOSE_MODEL: m # mine\nextensions:\n");
	expect((Bun.YAML.parse(goose) as any).extensions).toMatchObject({ developer: { enabled: true }, "extra-memory": { enabled: true, type: "stdio", cmd: process.execPath } });
	expect((await file(".agents/plugins/extra-memory/hooks/hooks.json").json()).hooks.Stop[0].hooks[0]).toMatchObject({ type: "command", timeout: 5, command: expect.stringContaining("stop --client goose") });
	expect(await file(".agents/plugins/extra-memory/plugin.json").json()).toMatchObject({ name: "extra-memory" });
	expect(Bun.YAML.parse(await file(".aider.conf.yml").text())).toEqual({ "dark-mode": true, notifications: true, "notifications-command": expect.stringMatching(/^"\/.*" "\/.*hook\.ts" stop --client aider$/) });
	const hermes = await file(".hermes/config.yaml").text(), hooksThere = { on_session_end: [{ command: "./x.sh" }, { timeout: 5, command: expect.stringMatching(/^"\/.*" "\/.*hook\.ts" stop --client hermes$/) }], pre_llm_call: [{ command: expect.stringContaining("prompt --client hermes") }] };
	expect(hermes).toStartWith("model: m # mine\n");
	expect(Bun.YAML.parse(hermes)).toMatchObject({ model: "m", hooks: hooksThere, mcp_servers: { "extra-memory": { command: process.execPath, env: { XM_CLIENT: "hermes" } } } });
	expect((await run(["hermes"])).out).toContain("config.yaml is already right");
	const ours = (await file(`${nanocoder}/agents.config.json`).json()).nanocoder;
	expect(ours).toMatchObject({ providers: [{ name: "p" }], hooks: { "session-end": [{ command: "./x.sh" }, { timeout: 5000, command: expect.stringContaining("stop --client nanocoder") }] } });
	expect(Object.keys(ours.hooks).sort()).toEqual(["pre-compact", "session-end", "session-start", "user-prompt-submit"]);
	expect((await file(`${nanocoder}/.mcp.json`).json()).mcpServers["extra-memory"]).toMatchObject({ transport: "stdio", command: process.execPath });
	const events: string[] = [];
	(await import(file(".pi/agent/extensions/extra-memory.js").name!)).default({ on: (event: string) => events.push(event) });
	expect(events).toEqual(["before_agent_start", "agent_settled"]);
	(await import(file(".omp/agent/extensions/extra-memory.js").name!)).default({ on: (event: string) => events.push(event) });
	expect(events.slice(2)).toEqual(["before_agent_start", "agent_end", "session_shutdown"]);
	expect(await file(".letta/mods/extra-memory.js").text()).toContain("client/letta-mod.ts");
	expect((await file(".grok/hooks/extra-memory.json").json()).hooks.PreToolUse[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("tool --client grok-build") });
	expect(await file(".grok/config.toml").text()).toStartWith('[models]\ndefault = "m" # mine\n\n[mcp_servers.extra-memory]\n');
	expect((await file(".omp/agent/mcp.json").json()).mcpServers["extra-memory"]).toMatchObject({ command: process.execPath });
	expect(await file(".config/kilo/plugins/extra-memory.js").text()).toContain(', name: "kilo" }');
	expect(await file(".config/kilo/kilo.jsonc").text()).toContain("// mine");
	expect(Bun.JSONC.parse(await file(".config/kilo/kilo.jsonc").text())).toMatchObject({ model: "m", mcp: { "extra-memory": { type: "local", enabled: true } } });
	const loader = file(".config/opencode/plugins/extra-memory.js");
	expect(Object.keys(await import(loader.name!))).toEqual(["ExtraMemory"]);
	expect(await loader.text()).toContain(JSON.stringify(process.execPath));
	expect((await file(".config/opencode/opencode.json").json()).mcp["extra-memory"]).toMatchObject({ type: "local", enabled: true });
	expect(await file("calls").text()).toContain('code --add-mcp {"name":"extra-memory","type":"stdio"');

	const names = Object.keys(CLIENTS), installed = await snapshot();
	expect((await run([...names, "--dry-run"], {}, "uninstall")).code).toBe(0);
	expect(await snapshot()).toEqual(installed);
	const gone = await run(names, {}, "uninstall");
	expect(gone).toMatchObject({ code: 0, err: expect.stringContaining("Disconnecting Codex CLI ...") });
	const after = await snapshot();
	// What was there is as before, except for what was already ours. What is new holds nothing of ours.
	for (const [path, text] of Object.entries(after)) {
		const now = parsed(path, text), was = parsed(path, before[path] ?? "");
		expect({ path, text: text.includes("mcp/server.ts") || text.includes("client/hook.ts") }).toEqual({ path, text: false });
		if (before[path] !== undefined && path !== ".openclaw/openclaw.json") expect({ path, now: bare(now) }).toEqual({ path, now: bare(was) });
	}
	expect(Object.keys(before).filter((path) => after[path] === undefined)).toEqual([]);
	for (const path of [".config/zed/settings.json", ".config/kilo/kilo.jsonc", ".xum/mcp.jsonc"]) for (const note of before[path].match(/\/\/.*/g)!) expect(after[path]).toContain(note);
	for (const path of [".kimi-code/config.toml", ".vibe/hooks.toml", ".grok/config.toml", ".config/goose/config.yaml", ".config/gptme/config.toml", ".hermes/config.yaml", ".aider.conf.yml"]) expect(after[path]).toBe(before[path]);
	expect(Object.keys(after).filter((path) => path.includes("plugins/extra-memory") || path.includes("plugins/extra_memory") || path.includes("skills/extra-memory") || path.includes("extensions/extra-memory") || path.includes("openclaw-plugin/"))).toEqual([]);
	const calls = await file("calls").text();
	for (const call of ["claude mcp remove --scope user extra-memory", "vibe mcp remove extra-memory", "openclaw plugins uninstall --force --keep-files extra-memory", "openclaw mcp unset extra-memory"]) expect(calls.trimEnd().split("\n").slice(-8)).toContain(call);
	expect((await run(["gemini"], {}, "uninstall")).out).toContain("nothing of extra-memory was found");
	// `install` leaves them out now, unless they are named.
	expect(await run([])).toMatchObject({ code: 1, err: expect.stringContaining("was disconnected. Name one") });
	const off = async () => file(".extra-memory/disconnected.json").json();
	expect(await off()).toEqual([...names].sort());
	expect((await run(["gemini", "copilot"])).code).toBe(0);
	expect(await off()).toEqual(names.filter((name) => !["gemini", "copilot", "vscode"].includes(name)).sort());
	expect((await run([])).out).toContain("Left out, as you disconnected them: Claude Code, ");
});
test("gptme's settings get our plugin and server, and lose only these", () => {
	const put = (text: string) => withGptme(text, "config.toml", "/c/extra_memory"), take = (text: string) => withoutGptme(text, "config.toml", "/c/extra_memory");
	for (const text of ["", "[user]\nname = \"Me\"\n", "[plugins]\nenabled = []\n", "[plugins]\npaths = [\n  \"/a\", # one\n  \"/b\",\n]\n", "[mcp]\nenabled = false\n", "[mcp]\nauto_start = true\n\n[user]\nname = \"x\"\n", "[mcp]\nenabled = true # on\n\n[[mcp.servers]]\nname = \"o\"\ncommand = \"c\"\n"]) {
		const next = put(text), settings = Bun.TOML.parse(next) as any;
		expect(put(next)).toBe(next);
		expect(settings.plugins.paths[0]).toBe("/c/extra_memory");
		expect(settings.mcp).toMatchObject({ enabled: !text.includes("enabled = false"), servers: expect.arrayContaining([expect.objectContaining({ name: "extra-memory" })]) });
		expect(take(next)).toBe(text);
		expect(take(text)).toBe(text);
	}
	// Nothing says who set the switch, so it stays when other servers are left.
	const off = "[[mcp.servers]]\nname = \"o\"\ncommand = \"c\"\n";
	expect(Bun.TOML.parse(put(off))).toMatchObject({ mcp: { enabled: true, servers: [{ name: "o" }, { name: "extra-memory" }] } });
	expect((Bun.TOML.parse(take(put(off))) as any).mcp.servers).toEqual([{ name: "o", command: "c" }]);
	expect(() => put("[[mcp.servers]]\nname = \"extra-memory\"\ncommand = \"c\"\n")).toThrow("has another MCP server");
	expect(() => put("plugins = { paths = [] }\n")).toThrow("by hand");
	expect(() => put("[plugins\n")).toThrow("is not valid TOML");
});
test("Aider's own notifications are not replaced", () => {
	const put = (text: string, repo = "/r/extra-memory") => withAider(text, "f.yml", aiderCommand("/b/bun", repo)), ours = aiderCommand("/b/bun", "/r/extra-memory");
	const first = put("# mine\nnotifications: false\nread: [a.md]\n");
	expect(first).toBe(`# mine\nnotifications: true\nread: [a.md]\nnotifications-command: ${JSON.stringify(ours)}\n`);
	expect(put(first)).toBe(first);
	expect(put(first, "/new/extra-memory")).toBe(first.replace("/r/", "/new/"));
	expect(() => put("notifications: true\n")).toThrow("take their place");
	expect(() => put("notifications-command: say done\n")).toThrow("already runs a command");
	const both = `notifications: true\nnotifications-command: ${JSON.stringify(`${ours}; say done`)}\n`;
	expect(put(both)).toBe(both);
	expect(() => withoutAider(both, "f.yml")).toThrow("by hand");
	expect(withoutAider(first, "f.yml")).toBe("# mine\nread: [a.md]\n");
	expect(withoutAider(put(""), "f.yml")).toBe("");
});
test("the hooks of Hermes Agent move with the repository, and another server with our name stays", () => {
	const set = { hooks: { pre_llm_call: "prompt" as const }, client: "hermes" as const, timeout: 5 }, put = (text: string, repo: string) => withHermes(text, "config.yaml", set, "/b/bun", repo);
	const first = put("# mine\na: 1\n", "/r/extra-memory");
	expect(put(first, "/r/extra-memory")).toBe(first);
	expect(() => put(first, "/new/extra-memory")).toThrow("another MCP server");
	expect(put(first.slice(0, first.indexOf("mcp_servers")), "/new/extra-memory")).toBe(first.replaceAll("/r/", "/new/"));
	expect(() => put("hooks: 1\n", "/r/extra-memory")).toThrow("expected form");
	expect(() => put("a: [\n", "/r/extra-memory")).toThrow("not a YAML file");
});
test("VS Code gets the hooks that its Copilot agent shares with Copilot CLI", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-vscode-")), hooks = Bun.file(join(home, "copilot/hooks/extra-memory.json"));
	expect(await run(["vscode"], { COPILOT_HOME: join(home, "copilot") })).toMatchObject({ code: 0, out: expect.stringContaining("registered the MCP server") });
	expect(Object.keys((await hooks.json()).hooks)).toEqual(["SessionStart", "UserPromptSubmit", "Stop"]);
	const before = await hooks.text();
	expect((await run(["copilot"], { COPILOT_HOME: join(home, "copilot") })).out).toContain("extra-memory.json is already right");
	expect(await hooks.text()).toBe(before);
	await rm(home, { recursive: true });
});
test("hooks in a TOML file are added once, moved with the repository, and leave the rest alone", () => {
	const set = { hooks: { Stop: "stop" as const }, client: "kimi" as const, timeout: 5, toml: (event: string, command: string) => ({ event, command, timeout: 5 }) };
	const put = (text: string, repo = "/r/extra-memory") => withTomlHooks(text, "config.toml", set, "/b/bun", repo, "/home/u");
	const mine = '# mine\n[[hooks]] # first\nevent = "Stop"\ncommand = "./mine.sh"\n\n[loop]\nmax = 3';
	const first = put(mine);
	expect(first).toBe(`${mine}\n\n[[hooks]]\nevent = "Stop"\ncommand = "\\"/b/bun\\" \\"/r/extra-memory/client/hook.ts\\" stop --client kimi"\ntimeout = 5\n`);
	expect(put(first)).toBe(first);
	expect(put(first, "/new/extra-memory")).toBe(first.replace("/r/", "/new/"));
	expect(put("")).toStartWith("[[hooks]]\n");
	expect(() => put(first + first.slice(mine.length))).toThrow("by hand");
	expect(() => put('hooks = [{ event = "Stop", command = "x" }]\n')).toThrow("Nothing was changed");
	expect(() => put("a = ")).toThrow("not valid TOML");
});
test("a file with comments keeps them", () => {
	const entry = { type: "local", enabled: true };
	const added = (text: string) => addToCommented(text, "mcp", entry);
	expect(added('{\n  // mine {\n  "a": "}", /* , */\n}')).toBe('{\n  "mcp": {"extra-memory":{"type":"local","enabled":true}},\n  // mine {\n  "a": "}", /* , */\n}');
	expect(added('{"x": {"mcp": {}}, "mcp": { // servers\n "o": {} } }')).toBe('{"x": {"mcp": {}}, "mcp": {\n    "extra-memory": {"type":"local","enabled":true}, // servers\n "o": {} } }');
	for (const text of ["{}", '{"mcp": {}}', "// top\n{ /* none */ }", '{"list": [{"mcp": {}}], "mcp": {"o": {"command": ["a"]}},}']) {
		const once = added(text);
		expect((Bun.JSONC.parse(once) as any).mcp["extra-memory"]).toEqual(entry);
		expect(added(once)).toBe(once);
	}
	expect(() => added('{"mcp": {"claude-extra-mem": {}}} // x')).toThrow("Remove it by hand");
});
test("Cursor's hooks have no groups, are added once, and leave others alone", () => {
	const set = { hooks: { beforeSubmitPrompt: "stop" as const }, client: "cursor" as const, timeout: 5, flat: true };
	const first = withHooks({ hooks: { beforeSubmitPrompt: [{ command: "./mine.sh" }] } }, set, "/b/bun", "/r/extra-memory", "/home/u").settings;
	expect(first.hooks!.beforeSubmitPrompt).toEqual([{ command: "./mine.sh" }, { command: '"/b/bun" "/r/extra-memory/client/hook.ts" stop --client cursor', timeout: 5 }]);
	expect(withHooks(first, set, "/b/bun", "/r/extra-memory", "/home/u").changed).toEqual([]);
	first.hooks!.beforeSubmitPrompt.push({ ...first.hooks!.beforeSubmitPrompt[1] });
	const moved = withHooks(first, set, "/b/bun", "/moved/extra-memory", "/home/u").settings;
	expect(moved.hooks!.beforeSubmitPrompt).toEqual([{ command: "./mine.sh" }, { command: '"/b/bun" "/moved/extra-memory/client/hook.ts" stop --client cursor', timeout: 5 }]);
});
test("OpenHands' hooks keep the form that the file has", () => {
	const set = { hooks: { UserPromptSubmit: "prompt" as const, Stop: "stop" as const }, client: "openhands" as const, timeout: 5, bare: true };
	const put = (settings: Settings) => withHooks(settings, set, "/b/bun", "/r/extra-memory", "/home/u");
	const mine = { hooks: [{ command: "./mine.sh" }] };
	expect(Object.keys(put({}).settings)).toEqual(["hooks"]);
	expect(put({ hooks: { Stop: [mine] } }).settings).toMatchObject({ hooks: { Stop: [mine, {}], UserPromptSubmit: [{}] } });
	const bare = put({ stop: [mine] }).settings;
	expect(bare).toMatchObject({ stop: [mine, {}], UserPromptSubmit: [{}] });
	expect(Object.keys(bare)).toEqual(["stop", "UserPromptSubmit"]);
	expect(put(bare)).toEqual({ settings: bare, changed: [] });
});
test("Codex without its command is connected through config.toml", async () => {
	const home = join(dir, "codex-app");
	const env = { CODEX_HOME: home, PATH: "/usr/bin:/bin" };
	await Bun.write(join(home, "config.toml"), 'model = "x"\n[mcp_servers.other]\ncommand = "o"');
	expect((await run(["codex"], env)).code).toBe(0);
	const text = await Bun.file(join(home, "config.toml")).text();
	expect(text).toStartWith('model = "x"\n[mcp_servers.other]\ncommand = "o"\n\n[mcp_servers.extra-memory]\n');
	expect((Bun.TOML.parse(text) as any).mcp_servers["extra-memory"].args[0]).toEndWith("mcp/server.ts");
	expect((await run(["codex"], env)).out).toContain("config.toml is already right");
});
test("Open Interpreter is connected like Codex, and its settings name it to the MCP server", async () => {
	const home = join(dir, "interpreter"), env = { INTERPRETER_HOME: home, PATH: "/usr/bin:/bin" };
	expect((await run(["interpreter"], env)).out).toContain("type /hooks");
	expect((await Bun.file(join(home, "hooks.json")).json()).hooks.Stop[0].hooks[0]).toMatchObject({ timeout: 5, command: expect.stringContaining("stop --client interpreter") });
	expect(Bun.TOML.parse(await Bun.file(join(home, "config.toml")).text())).toMatchObject({ mcp_servers: { "extra-memory": { command: process.execPath, env: { XM_CLIENT: "interpreter" } } } });
	expect((await run(["interpreter"], env)).out).toContain("config.toml is already right");
});
test("a command that hangs is given up", async () => {
	const bin = join(dir, "slow");
	await Bun.write(join(bin, "claude"), "#!/bin/sh\nsleep 20 &\nsleep 20\n");
	await chmod(join(bin, "claude"), 0o755);
	const { code, out } = await run(["claude-code"], { CLAUDE_CONFIG_DIR: join(dir, "c"), PATH: `${bin}:/usr/bin:/bin`, XM_INSTALL_TIMEOUT_MS: "300" });
	expect(code).toBe(1);
	expect(out).toContain('"claude mcp add" failed: it did not finish in 0.3 seconds');
	await Bun.write(join(bin, "claude"), "#!/bin/sh\nsleep 20 &\necho no >&2\nexit 3\n"); // leaves a helper behind
	expect((await run(["claude-code"], { CLAUDE_CONFIG_DIR: join(dir, "c"), PATH: `${bin}:/usr/bin:/bin` })).out).toContain('"claude mcp add" failed: no');
}, 15_000);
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

test("the MCP server goes into a YAML file as text, and only when nothing else changes", () => {
	const add = (text: string) => withYamlServer(text, "f"), servers = (text: string) => Object.keys((Bun.YAML.parse(add(text)) as any).extensions);
	for (const text of ["", "a: 1", "extensions:\n", "extensions: {} # none\nb: 2\n"]) expect(servers(text)).toEqual(["extra-memory"]);
	expect(add("extensions: {} # none\nb: 2\n")).toMatch(/^extensions: # none\n {2}extra-memory:[^]*\nb: 2\n$/);
	expect(servers("extensions:\n    # mine\n    dev:\n        enabled: true\n")).toEqual(["extra-memory", "dev"]);
	expect(add(add("a: 1\n"))).toBe(add("a: 1\n"));
	const off = add("").replace("enabled: true", "enabled: false");
	expect(add(off)).toBe(off);
	for (const text of ["- a\n", "a: [\n", "extensions: {dev: {enabled: true}}\n", "extensions:\n  extra-memory:\n    cmd: other\n"]) expect(() => add(text)).toThrow("Nothing in it was changed");
});
