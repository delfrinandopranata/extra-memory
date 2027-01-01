import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { toolOf } from "./client";

test("a tool is known by the name that it gives an MCP server", () => {
	for (const [says, name] of [["claude-code", "claude-code"], ["codex-mcp-client", "codex"], ["github-copilot-developer", "copilot"], ["crush", "crush"],
		["factory-cli", "droid"], ["gemini-cli-mcp-client", "gemini"], ["kimi-code", "kimi"], ["qwen-cli-mcp-client-extra-memory", "qwen"],
		["mistral-vibe", "vibe"], ["mistralai-vibe-local-harness", "vibe"], ["nanocoder-mcp-client", "nanocoder"], ["xum", "xum"], ["Zed", "zed"]]) expect(toolOf(says!)).toEqual({ name: name!, stored: true });
	expect(toolOf("pipeline-tool")).toEqual({ name: "pipeline-tool", stored: false });
	expect(toolOf("claude-ai")).toEqual({ name: "claude-ai", stored: false });
});
test("a tool that gives another name is named by its settings", () => {
	expect(toolOf("fastmcp").name).toBe("fastmcp");
	process.env.XM_CLIENT = "openhands";
	try {
		expect(toolOf("fastmcp").name).toBe("openhands");
		expect(toolOf("codex-mcp-client").name).toBe("codex");
		process.env.XM_CLIENT = "hermes";
		expect(toolOf("mcp").name).toBe("hermes");
		process.env.XM_CLIENT = "gptme";
		expect(toolOf("mcp").name).toBe("gptme");
		process.env.XM_CLIENT = "nanobot";
		expect(toolOf("mcp")).toEqual({ name: "nanobot", stored: true });
		process.env.XM_CLIENT = "llxprt"; // LLxprt Code gives the name of Gemini CLI
		expect(toolOf("gemini-cli-mcp-client").name).toBe("llxprt");
		process.env.XM_CLIENT = "mastracode"; // Mastra Code gives the name of our server
		expect(toolOf("extra-memory").name).toBe("mastracode");
		process.env.XM_CLIENT = "interpreter"; // Open Interpreter gives the name of Codex
		expect(toolOf("codex-mcp-client")).toEqual({ name: "interpreter", stored: true });
	} finally { delete process.env.XM_CLIENT; }
});
test("a tool that a plugin or hook of ours stores counts only when that is installed", () => {
	const dir = mkdtempSync(join(tmpdir(), "xm-client-"));
	const names = ["CLINE_DIR", "CODEBUDDY_CONFIG_DIR", "PI_CODING_AGENT_DIR", "XDG_CONFIG_HOME"] as const;
	const old = names.map((name) => process.env[name]);
	for (const name of names) process.env[name] = join(dir, name);
	const tools: [says: string, name: string, file: string][] = [
		["@cline/core", "cline", join(dir, "CLINE_DIR", "plugins", "extra-memory.js")],
		["extra-memory", "codebuddy", join(dir, "CODEBUDDY_CONFIG_DIR", "settings.json")],
		["pi", "pi", join(dir, "PI_CODING_AGENT_DIR", "extensions", "extra-memory.js")],
		["kilo", "kilo", join(dir, "XDG_CONFIG_HOME", "kilo", "plugins", "extra-memory.js")],
		["gptme", "gptme", join(dir, "XDG_CONFIG_HOME", "gptme", "plugins", "extra_memory", "hooks", "__init__.py")],
		["opencode", "opencode", join(dir, "XDG_CONFIG_HOME", "opencode", "plugins", "extra-memory.js")],
	];
	try {
		for (const [says, name, file] of tools) {
			expect(toolOf(says).stored).toBe(false);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, "bun /x/extra-memory/client/hook.ts stop");
			expect(toolOf(says)).toEqual({ name, stored: true });
		}
	} finally {
		names.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; });
		rmSync(dir, { recursive: true, force: true });
	}
});
