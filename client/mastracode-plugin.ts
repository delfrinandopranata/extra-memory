/**
 * Plugin of Mastra Code, whose hooks cannot add text to a prompt. Mastra Code loads this file into itself, so it uses nothing but Node and
 * leaves all work to hook.ts. `cli/main.ts install` writes a file in its plugin folder that loads this. Never blocks or fails a session: every error is dropped.
 */
// Node itself reads this file, and needs the ending.
import { HOOK, runHook, type PluginOptions } from "./plugin.ts";

interface Message { role: string; type?: string; threadId?: string; content?: { parts?: { type?: string; text?: string }[] } }
interface Sent { role: string; content: unknown }
interface Context { cwd?: string; getActiveSession?: () => { thread?: { getId?: () => string | null } } | undefined }

const KEEP = 200;

export function mastraCode({ bun = "bun", hook = HOOK }: PluginOptions = {}) {
	/** What was found for each prompt. It is given again with every request, so that the earlier part of a chat stays the same to the model. */
	const found: { prompt: string; text: string }[] = [], started = new Set<string>();
	return {
		id: "extra-memory", name: "extra-memory", description: "Recalls and stores past work",
		processors: (ctx: Context) => {
			const own = (thread: string | undefined) => { const open = ctx.getActiveSession?.()?.thread?.getId?.(); return Boolean(thread) && (!open || open === thread); }; // not a subagent's
			return {
				input: [{
					id: "extra-memory-recall",
					processInput: async ({ messages }: { messages: Message[] }) => {
						try {
							const last = messages.at(-1), thread = last?.threadId;
							if (!last || !thread || !own(thread) || !(last.role === "user" || (last.role === "signal" && last.type === "user"))) return messages;
							const prompt = (last.content?.parts ?? []).map((p) => (p.type === "text" ? p.text ?? "" : "")).filter(Boolean).join("\n").trim();
							if (!prompt) return messages;
							const input = { session_id: thread, cwd: ctx.cwd, prompt };
							const text = (await Promise.all([started.has(thread) ? "" : runHook(bun, hook, "mastracode", "session-start", input), runHook(bun, hook, "mastracode", "prompt", input)])).filter(Boolean).join("\n\n");
							started.add(thread);
							if (text) { found.push({ prompt, text }); found.splice(0, found.length - KEEP); }
						} catch { /* memory must never break a session */ }
						return messages;
					},
					// Only what is sent changes, so the text does not become part of the chat.
					processLLMRequest: ({ prompt }: { prompt: Sent[] }) => {
						try {
							const next = [...prompt];
							let at = next.length;
							for (const { prompt: asked, text } of found.toReversed()) {
								const i = next.slice(0, at).findLastIndex((m) => m.role === "user" && Array.isArray(m.content) && m.content.some((p: { text?: unknown }) => typeof p?.text === "string" && p.text.includes(asked)));
								if (i < 0) continue;
								next[i] = { ...next[i], content: [...next[i].content as unknown[], { type: "text", text }] };
								at = i;
							}
							return { prompt: next };
						} catch { return undefined; }
					},
				}],
				output: [{
					id: "extra-memory-store",
					processOutputResult: async ({ messages }: { messages: Message[] }) => {
						try { await runHook(bun, hook, "mastracode", "stop", { session_id: messages[0]?.threadId, cwd: ctx.cwd }); } catch { /* memory must never break a session */ }
						return messages;
					},
				}],
			};
		},
	};
}
