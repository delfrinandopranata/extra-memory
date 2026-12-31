/**
 * Extension of Pi and Oh My Pi. Pi loads this file into itself, so it uses nothing but Node and leaves all work to hook.ts.
 * `cli/main.ts install` writes a file in Pi's extension folder that loads it. Never blocks or fails a session: every error is dropped.
 */
import { basename } from "node:path";
import { HOOK, runHook, type PluginOptions } from "./plugin";

interface Context { cwd: string; sessionManager: { getSessionId(): string; getSessionFile(): string | undefined } }
interface Pi { on(event: string, handler: (event: { messageType?: string; prompt?: string }, ctx: Context) => Promise<unknown>): void }

export function extraMemory(pi: Pi, { bun = "bun", hook = HOOK, name = "pi" }: PluginOptions & { name?: "pi" | "omp" } = {}) {
	// Pi loads an extension again for each session.
	let started = false;
	pi.on("before_agent_start", async (event, ctx) => {
		try {
			if (event.messageType === "custom" || !event.prompt) return;
			// Oh My Pi loads it for each subagent too, whose file is named after the subagent.
			const file = ctx.sessionManager.getSessionFile();
			if (name === "omp" && file && !/^\d{4}-\d\d-\d\dT/.test(basename(file))) return;
			const input = { session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, prompt: event.prompt };
			const found = await Promise.all([started ? "" : runHook(bun, hook, name, "session-start", input), runHook(bun, hook, name, "prompt", input)]);
			started = true;
			const content = found.filter(Boolean).join("\n\n");
			if (content) return { message: { customType: "extra-memory", content, display: false } };
		} catch { /* memory must never break a session */ }
	});
	const store = async (_: unknown, ctx: Context) => {
		try {
			const file = ctx.sessionManager.getSessionFile(); // none with --no-session
			if (file) await runHook(bun, hook, name, "stop", { session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, transcript_path: file });
		} catch { /* memory must never break a session */ }
	};
	// Oh My Pi has no agent_settled, and a one-off run ends without waiting for agent_end.
	for (const event of name === "omp" ? ["agent_end", "session_shutdown"] : ["agent_settled"]) pi.on(event, store);
}
