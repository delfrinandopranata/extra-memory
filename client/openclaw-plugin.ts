/**
 * Plugin of OpenClaw. OpenClaw loads this file into itself, so it uses nothing but Node and leaves all work to hook.ts.
 * `cli/main.ts install` writes a folder that loads it, and the person approves it. Never blocks or fails a session: every error is dropped.
 */
import { join } from "node:path";
import { runHook } from "./plugin";

interface Context { sessionId?: string; sessionKey?: string; agentId?: string; workspaceDir?: string; trigger?: string; channel?: string; messageProvider?: string; senderId?: string; requesterDeviceId?: string }
interface Api {
	on(event: string, handler: (event: { prompt?: string; currentUserMessage?: string }, ctx: Context) => Promise<unknown>): void;
}

/** Whether the owner asks in a terminal or in OpenClaw's own window. What is recalled in a chat channel could reach someone else. */
export const isPrivate = ({ trigger, sessionKey = "", channel, messageProvider, senderId, requesterDeviceId }: Context) => {
	const from = messageProvider ?? channel;
	return trigger === "user" && !/:(group|channel|thread|subagent|cron):/.test(sessionKey) && (from === undefined ? !senderId || Boolean(requesterDeviceId) : from === "webchat" && Boolean(requesterDeviceId));
};

/** OpenClaw runs a copy of this code from a folder of its own, so every path is given. */
export const openclawPlugin = ({ bun, hook, agents }: { bun: string; hook: string; agents: string }) => ({
	id: "extra-memory", name: "extra-memory", description: "Recalls and stores past work",
	register(api: Api) {
		// The Gateway runs for days, with many sessions.
		const started = new Set<string>();
		api.on("before_prompt_build", async (event, ctx) => {
			try {
				const prompt = event.currentUserMessage ?? event.prompt, session = ctx.sessionId;
				if (!prompt || !session || !isPrivate(ctx)) return;
				const input = { session_id: session, cwd: ctx.workspaceDir, prompt };
				const found = await Promise.all([started.has(session) ? "" : runHook(bun, hook, "openclaw", "session-start", input), runHook(bun, hook, "openclaw", "prompt", input)]);
				started.add(session);
				const prependContext = found.filter(Boolean).join("\n\n");
				if (prependContext) return { prependContext };
			} catch { /* memory must never break a session */ }
		});
		api.on("agent_end", async (_, ctx) => {
			try {
				if (ctx.trigger !== "user" || !ctx.agentId) return;
				await runHook(bun, hook, "openclaw", "stop", { session_id: ctx.sessionId, cwd: ctx.workspaceDir, transcript_path: join(agents, ctx.agentId, "agent", "openclaw-agent.sqlite") });
			} catch { /* memory must never break a session */ }
		});
	},
});
