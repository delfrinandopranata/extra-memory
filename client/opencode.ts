/**
 * Plugin of opencode and of Kilo Code, which is built on it. Both load this file into itself, so it uses nothing but Node and leaves all work to hook.ts.
 * `cli/main.ts install` writes a file in their plugin folder that loads it. Never blocks or fails a session: every error is dropped.
 */
import { HOOK, runHook, type PluginOptions } from "./plugin";

interface Part { id: string; type: string; text?: string; synthetic?: boolean; [key: string]: unknown }
interface Message { info: { id: string; [key: string]: unknown }; parts: Part[] }
interface Session { id: string; parentID?: string; directory?: string }
interface Input {
	directory: string;
	client: { session: {
		get(o: { path: { id: string } }): Promise<{ data?: Session }>;
		messages(o: { path: { id: string } }): Promise<{ data?: Message[] }>;
	} };
}
export const ExtraMemory = async ({ client, directory }: Input, { bun = "bun", hook = HOOK, name = "opencode" }: PluginOptions & { name?: "opencode" | "kilo" } = {}) => {
	const started = new Set<string>();
	/** Per session, how many messages are stored. A new process sends a session once from its start: the memory drops what it has. */
	const stored = new Map<string, number>();
	return {
		event: async ({ event }: { event: { type: string; properties?: { sessionID?: string; info?: Session } } }) => {
			try {
				const { info, sessionID: id } = event.properties ?? {};
				if (event.type === "session.created" && info && !info.parentID) started.add(info.id);
				if (event.type !== "session.idle" || !id) return;
				const [{ data: session }, { data: messages = [] }] = await Promise.all([client.session.get({ path: { id } }), client.session.messages({ path: { id } })]);
				// Undoing a prompt makes the list shorter.
				const from = Math.min(stored.get(id) ?? 0, messages.length);
				if (from === messages.length) return;
				const done = await runHook(bun, hook, name, "stop", { session_id: id, parent_id: session?.parentID, cwd: session?.directory ?? directory, messages: messages.slice(from) });
				if (done) stored.set(id, messages.length);
			} catch { /* memory must never break a session */ }
		},
		"chat.message": async ({ sessionID }: { sessionID: string }, { message, parts }: { message: { id: string }; parts: Part[] }) => {
			try {
				const prompt = parts.filter((p) => p.type === "text" && !p.synthetic).map((p) => p.text).join("\n");
				const input = { session_id: sessionID, cwd: directory, prompt };
				const found = await Promise.all([started.delete(sessionID) ? runHook(bun, hook, name, "session-start", input) : "", runHook(bun, hook, name, "prompt", input)]);
				const text = found.filter(Boolean).join("\n\n");
				// Ids of opencode sort by time. One made from the prompt's own id comes right after it.
				const last = parts.at(-1);
				if (text && last) parts.push({ id: `${last.id}x`, sessionID, messageID: message.id, type: "text", text, synthetic: true });
			} catch { /* memory must never break a session */ }
		},
	};
};
