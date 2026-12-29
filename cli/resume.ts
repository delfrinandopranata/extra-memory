/** The command that opens a stored session again in the AI tool where it ran. */
const COMMANDS: Record<string, string> = {
	"claude-code": "claude --resume", codex: "codex resume", copilot: "copilot --resume=", gemini: "gemini --resume", opencode: "opencode --session",
};
/** An id comes from the memory and ends up in a command that a person pastes: anything else than these characters gets none. */
const PLAIN_ID = /^[A-Za-z0-9][\w-]*$/;

/** Null for a tool that cannot open a session by its id, such as Cursor and Zed. */
export function resumeCommand(s: { session_id: string; client?: string | null; cwd?: string | null }): string | null {
	const client = s.client ?? "claude-code"; // stored before the memory knew other tools
	const command = Object.hasOwn(COMMANDS, client) ? COMMANDS[client] : undefined;
	if (!command || !PLAIN_ID.test(s.session_id)) return null;
	const open = `${command}${command.endsWith("=") ? "" : " "}${s.session_id}`;
	if (!s.cwd) return open;
	// A folder with a line break or another control character could hide a part of the command.
	if (!s.cwd.startsWith("/") || /\p{C}/u.test(s.cwd)) return null;
	return `cd ${/^[\w./-]+$/.test(s.cwd) ? s.cwd : `'${s.cwd.replace(/'/g, "'\\''")}'`} && ${open}`;
}
