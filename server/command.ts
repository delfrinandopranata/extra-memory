/** Which shell commands an AI ran. */

/** Tool calls that run a shell command, by the names that the supported AI tools give them. */
export const SHELL_TOOLS = ["bash", "exec", "exec_command", "execute", "execute_command", "local_shell_call", "powershell", "process.start", "run_commands", "run_in_terminal", "run_shell_command", "run_terminal_cmd", "run_terminal_command", "shell", "shell_command", "terminal"];

/** `["bash", "-lc", "make"]` is the command `make`. */
const joined = (parts: unknown[]): string => (parts.length === 3 && /^-l?c$|^-command$/i.test(String(parts[1])) ? String(parts[2]) : parts.join(" "));

const FIELD = /(?<!\\)"(?:command|cmd|commands)"\s*:\s*\[?\s*"((?:[^"\\]|\\.)*)/;

/** The command in the input of a shell tool. The input can be cut off: then the command is taken as far as it goes. */
export function shellCommand(text: string): string | null {
	let found: unknown;
	try {
		const input = JSON.parse(text);
		found = typeof input === "string" ? input : input?.command ?? input?.cmd ?? input?.action?.command ?? (Array.isArray(input?.commands) ? input.commands.join("\n") : undefined);
	} catch {
		const field = text.match(FIELD)?.[1];
		try { found = field === undefined ? (/^\s*[[{]/.test(text) ? null : text) : JSON.parse(`"${field}"`); } catch { return null; }
	}
	const command = Array.isArray(found) ? joined(found) : found;
	return typeof command === "string" && command.trim() ? command.trim() : null;
}
