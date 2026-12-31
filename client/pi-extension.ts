/**
 * Extension of Pi. Pi loads this file into itself, so it uses nothing but Node and leaves all work to hook.ts.
 * `cli/main.ts install` writes a file in Pi's extension folder that loads it. Never blocks or fails a session: every error is dropped.
 */
import { HOOK, runHook, type PluginOptions } from "./plugin";

interface Context { cwd: string; sessionManager: { getSessionId(): string; getSessionFile(): string | undefined } }
interface Pi { on(event: string, handler: (event: { messageType?: string; prompt?: string }, ctx: Context) => Promise<unknown>): void }

export function extraMemory(pi: Pi, { bun = "bun", hook = HOOK }: PluginOptions = {}) {
	// Pi loads an extension again for each session.
	let started = false;
	pi.on("before_agent_start", async (event, ctx) => {
		try {
			if (event.messageType === "custom" || !event.prompt) return;
			const input = { session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, prompt: event.prompt };
			const found = await Promise.all([started ? "" : runHook(bun, hook, "pi", "session-start", input), runHook(bun, hook, "pi", "prompt", input)]);
			started = true;
			const content = found.filter(Boolean).join("\n\n");
			if (content) return { message: { customType: "extra-memory", content, display: false } };
		} catch { /* memory must never break a session */ }
	});
	pi.on("agent_settled", async (_, ctx) => {
		try {
			const file = ctx.sessionManager.getSessionFile(); // none with --no-session
			if (file) await runHook(bun, hook, "pi", "stop", { session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, transcript_path: file });
		} catch { /* memory must never break a session */ }
	});
}
