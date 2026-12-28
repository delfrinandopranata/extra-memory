/**
 * Plugin of opencode. opencode loads this file into itself, so it uses nothing but Node and leaves all work to hook.ts.
 * `cli/main.ts install` writes a file in opencode's plugin folder that loads it. Never blocks or fails a session: every error is dropped.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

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
interface Options { bun?: string; hook?: string }

const HOOK = fileURLToPath(new URL("./hook.ts", import.meta.url));
const TIMEOUT_MS = 5000;

/** What the hook prints, or "" when it fails or is slow. */
const run = (bun: string, hook: string, mode: string, input: object) => new Promise<string>((resolve) => {
	const child = spawn(bun, [hook, mode, "--client", "opencode"], { stdio: ["pipe", "pipe", "ignore"], timeout: TIMEOUT_MS });
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (part: string) => { out += part; });
	child.stdin.on("error", () => {});
	child.on("error", () => resolve("")).on("close", (code) => resolve(code === 0 ? out.trim() : ""));
	child.stdin.end(JSON.stringify(input));
});

export const ExtraMemory = async ({ client, directory }: Input, { bun = "bun", hook = HOOK }: Options = {}) => {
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
				const done = await run(bun, hook, "stop", { session_id: id, parent_id: session?.parentID, cwd: session?.directory ?? directory, messages: messages.slice(from) });
				if (done) stored.set(id, messages.length);
			} catch { /* memory must never break a session */ }
		},
		"chat.message": async ({ sessionID }: { sessionID: string }, { message, parts }: { message: { id: string }; parts: Part[] }) => {
			try {
				const prompt = parts.filter((p) => p.type === "text" && !p.synthetic).map((p) => p.text).join("\n");
				const input = { session_id: sessionID, cwd: directory, prompt };
				const found = await Promise.all([started.delete(sessionID) ? run(bun, hook, "session-start", input) : "", run(bun, hook, "prompt", input)]);
				const text = found.filter(Boolean).join("\n\n");
				// Ids of opencode sort by time. One made from the prompt's own id comes right after it.
				const last = parts.at(-1);
				if (text && last) parts.push({ id: `${last.id}x`, sessionID, messageID: message.id, type: "text", text, synthetic: true });
			} catch { /* memory must never break a session */ }
		},
	};
};
