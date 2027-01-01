/** Which AI tool runs this MCP server, from the name that it gives in `initialize`, and whether its sessions are stored without the model's help. */
import { join } from "node:path";
import { clinePlugin } from "../client/cline";
import { codebuddyDir } from "../client/codebuddy";
import { callsUs, cursorHooks, kiloPlugin, opencodePlugin } from "../client/common";
import { gooseHooks } from "../client/goose";
import { gptmePlugin } from "../client/gptme";
import { hermesConfig } from "../client/hermes";
import { lettaMod } from "../client/letta";
import { llxprtSettings } from "../client/llxprt";
import { mastracodePlugin } from "../client/mastracode";
import { openclawLinked } from "../client/openclaw";
import { openhandsHooks } from "../client/openhands";
import { ompExtension, piExtension } from "../client/pi";

const always = () => true;
/** Tools stored from their session files or by hooks. One that only a plugin of ours stores counts when the plugin is there. */
const TOOLS: { name: string; says: RegExp; stored: () => boolean }[] = [
	{ name: "claude-code", says: /^claude-code/i, stored: always },
	{ name: "cline", says: /^(@cline\/|cline)/i, stored: () => callsUs(clinePlugin()) },
	{ name: "codex", says: /^codex/i, stored: always },
	{ name: "copilot", says: /^(github-)?copilot/i, stored: always },
	{ name: "crush", says: /^crush/i, stored: always },
	{ name: "cursor", says: /^cursor/i, stored: () => callsUs(cursorHooks()) },
	{ name: "deepagents", says: /^deep-?agents/i, stored: always },
	{ name: "droid", says: /^factory-cli/i, stored: always },
	{ name: "gemini", says: /^gemini/i, stored: always },
	{ name: "goose", says: /^goose/i, stored: () => callsUs(gooseHooks()) },
	{ name: "gptme", says: /^gptme/i, stored: () => callsUs(gptmePlugin()) },
	{ name: "grok-build", says: /^grok/i, stored: always },
	{ name: "hermes", says: /^hermes/i, stored: () => callsUs(hermesConfig()) },
	{ name: "interpreter", says: /^interpreter$/i, stored: always },
	{ name: "kilo", says: /^kilo/i, stored: () => callsUs(kiloPlugin()) },
	{ name: "kimi", says: /^kimi/i, stored: always },
	{ name: "letta", says: /^letta/i, stored: () => callsUs(lettaMod()) },
	{ name: "llxprt", says: /^llxprt/i, stored: () => callsUs(llxprtSettings()) },
	{ name: "mastracode", says: /^mastra/i, stored: () => callsUs(mastracodePlugin()) },
	{ name: "nanobot", says: /^nanobot$/i, stored: always },
	{ name: "nanocoder", says: /^nanocoder/i, stored: always },
	{ name: "omp", says: /^omp\b/i, stored: () => callsUs(ompExtension()) },
	{ name: "openclaw", says: /^openclaw/i, stored: openclawLinked },
	{ name: "opencode", says: /^opencode/i, stored: () => callsUs(opencodePlugin()) },
	{ name: "openhands", says: /^openhands/i, stored: () => callsUs(openhandsHooks()) },
	{ name: "pi", says: /^pi$/i, stored: () => callsUs(piExtension()) },
	{ name: "qwen", says: /^qwen/i, stored: always },
	{ name: "vibe", says: /^mistral(ai)?-vibe/i, stored: always },
	{ name: "xum", says: /^(xum|mux)$/i, stored: always },
	{ name: "zed", says: /^zed/i, stored: always },
];

export function toolOf(client: string): { name: string; stored: boolean } {
	// OpenHands gives the name of the library that it uses, Open Interpreter that of Codex and LLxprt Code that of Gemini CLI, and Mastra Code the name under which the server is registered, so their settings name them to us.
	const named = process.env.XM_CLIENT;
	if (named && (named === "interpreter" ? /^codex/i : named === "llxprt" ? /^gemini/i : named === "mastracode" ? /^extra-memory$/ : /^(fastmcp|mcp)$/i).test(client)) client = named;
	// CodeBuddy Code gives that name too.
	if (client === "extra-memory" && callsUs(join(codebuddyDir(), "settings.json"))) return { name: "codebuddy", stored: true };
	const tool = TOOLS.find(({ says }) => says.test(client));
	return tool ? { name: tool.name, stored: tool.stored() } : { name: client, stored: false };
}
