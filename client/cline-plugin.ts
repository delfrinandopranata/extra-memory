/**
 * Plugin of Cline. Cline loads this file into itself, so it uses nothing but Node and leaves all work to hook.ts. Cline has hooks too, but
 * they run without the first prompt of a session. `cli/main.ts install` writes a file in Cline's plugin folder that loads this.
 * Never blocks or fails a session: every error is dropped.
 */
import { HOOK, runHook, type PluginOptions } from "./plugin";

interface Message { role?: string; content?: string | { type?: string; text?: string }[]; metadata?: { displayRole?: string } }
interface Run { snapshot: { parentAgentId?: string | null; messages?: Message[] } }
interface Setup { session?: { sessionId?: string }; cwd?: string; workspaceInfo?: { rootPath?: string } }

const textOf = ({ content = "" }: Message) => (typeof content === "string" ? content : content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"));

export function clinePlugin({ bun = "bun", hook = HOOK }: PluginOptions = {}) {
	let ctx: Setup = {}, started = "";
	const base = () => ({ session_id: ctx.session?.sessionId, cwd: ctx.cwd ?? ctx.workspaceInfo?.rootPath });
	return {
		name: "extra-memory", manifest: { capabilities: ["hooks"] },
		setup(_: unknown, setup: Setup) { ctx = setup ?? {}; },
		hooks: {
			beforeRun: async ({ snapshot }: Run) => {
				try {
					const input = { ...base(), prompt: "" }, id = input.session_id;
					const asked = snapshot.messages?.findLast((m) => m.role === "user" && m.metadata?.displayRole !== "system");
					if (snapshot.parentAgentId || !id || !asked) return;
					input.prompt = textOf(asked).replace(/<\/?user_input[^>]*>/g, "").trim();
					const found = await Promise.all([started === id ? "" : runHook(bun, hook, "cline", "session-start", input), input.prompt ? runHook(bun, hook, "cline", "prompt", input) : ""]);
					started = id;
					const appendContext = found.filter(Boolean).join("\n\n");
					if (appendContext) return { appendContext };
				} catch { /* memory must never break a session */ }
			},
			afterRun: async ({ snapshot }: Run) => {
				try { if (!snapshot.parentAgentId && base().session_id) await runHook(bun, hook, "cline", "stop", base()); } catch { /* memory must never break a session */ }
			},
		},
	};
}
