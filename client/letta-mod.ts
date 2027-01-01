/**
 * Mod of Letta Code. Letta loads it into itself, so it uses nothing but Node and leaves all work to hook.ts and the MCP server.
 * `cli/main.ts install` writes a file in Letta's mods folder that loads it. Never blocks or fails a session: every error is dropped.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HOOK, runHook, type PluginOptions } from "./plugin.ts";

interface Tool { name: string; description: string; inputSchema: object; annotations?: { readOnlyHint?: boolean } }
interface Turn { agentId: string | null; conversationId: string | null; input?: { type?: string; role?: string; content?: unknown }[] }
interface Context { cwd: string; conversation: { getHistory(): Promise<unknown[]> } }
interface Letta {
	capabilities: { tools?: boolean; events?: { turns?: boolean } };
	tools: { register(tool: object): () => void };
	events: { on(name: string, handler: (event: Turn, ctx: Context) => Promise<unknown>): () => void };
}

const SERVER = fileURLToPath(new URL("../mcp/server.ts", import.meta.url));
/** These change what is remembered, so Letta asks first. */
const WRITES = ["remember", "tag", "work_state_write"];

/** Letta sets MCP servers for each agent apart, so the mod offers the tools of ours itself. It starts the server for one request. */
const ask = (bun: string, server: string, method: string, params: object) => new Promise<any>((resolve, reject) => {
	const child = spawn(bun, [server], { stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (part: string) => { out += part; });
	child.stdin.on("error", () => {});
	child.on("error", reject).on("close", () => {
		try {
			const { result, error } = out.trim().split("\n").map((line) => JSON.parse(line)).find((reply) => reply.id === 2);
			if (error) reject(new Error(error.message)); else resolve(result);
		} catch { reject(new Error("extra-memory did not answer")); }
	});
	child.stdin.end([{ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "letta-code", version: "1" } } }, { id: 2, method, params }]
		.map((request) => `${JSON.stringify({ jsonrpc: "2.0", ...request })}\n`).join(""));
});

export async function lettaCode(letta: Letta, { bun = "bun", hook = HOOK, server = SERVER }: PluginOptions & { server?: string } = {}) {
	const undo: (() => void)[] = [];
	// A subagent's work comes back to the agent that started it.
	if (letta.capabilities.events?.turns && process.env.LETTA_CODE_AGENT_ROLE !== "subagent") {
		const started = new Set<string>();
		undo.push(letta.events.on("turn_start", async (event, { cwd }) => {
			try {
				const { agentId: agent_id, conversationId: conversation_id, input } = event;
				if (!conversation_id || !input) return;
				const content = input.filter((item) => item.role === "user").map((item) => item.content);
				if (content.length === 0) return;
				const turn = { agent_id, conversation_id, cwd, content: content.flat() }, key = `${agent_id} ${conversation_id}`;
				const found = (await Promise.all([started.has(key) ? "" : runHook(bun, hook, "letta", "session-start", turn), runHook(bun, hook, "letta", "prompt", turn)])).filter(Boolean).join("\n\n");
				started.add(key);
				if (found) return { input: [...input, { type: "message", role: "user", content: `<system-reminder>\n${found}\n</system-reminder>` }] };
			} catch { /* memory must never break a session */ }
		}), letta.events.on("turn_end", async ({ agentId: agent_id, conversationId: conversation_id }, ctx) => {
			try {
				// Conversations on this machine are read from their files. Those in Letta Cloud have none.
				const messages = agent_id?.startsWith("agent-local-") ? undefined : await ctx.conversation.getHistory();
				await runHook(bun, hook, "letta", "stop", { agent_id, conversation_id, cwd: ctx.cwd, messages });
			} catch { /* memory must never break a session */ }
		}));
	}
	if (letta.capabilities.tools) try {
		const { tools } = await ask(bun, server, "tools/list", {}) as { tools: Tool[] };
		for (const { name, description, inputSchema } of tools) undo.push(letta.tools.register({
			name: `extra_memory_${name}`, description, parameters: inputSchema, requiresApproval: WRITES.includes(name), parallelSafe: !WRITES.includes(name),
			async run(ctx: { args: object }) {
				const { content, isError } = await ask(bun, server, "tools/call", { name, arguments: ctx.args ?? {} });
				const text = content.map((part: { text?: string }) => part.text ?? "").join("\n");
				return isError ? { status: "error", content: text } : text;
			},
		}));
	} catch { /* memory must never break a session */ }
	return () => { for (const stop of undo.reverse()) stop(); };
}
