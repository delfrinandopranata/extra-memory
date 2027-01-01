/** Opens a stored session again in the AI tool where it ran, or goes on with it in another one. */
import { existsSync } from "node:fs";
import { api, MACHINE, type ClientConfig } from "../client/common";
import { warn } from "./print";
import { clean, handoverOf } from "../client/handover";
import { gooseOwnId } from "../client/goose";
import { lettaResume } from "../client/letta";
import { nanobotKey } from "../client/nanobot";
import { InputError, OldMemoryError, UsageError } from "./usage";

/** The program and its arguments, for a session id. */
const TOOLS: Record<string, (id: string) => string[]> = {
	"claude-code": (id) => ["claude", "--resume", id], codebuddy: (id) => ["codebuddy", "--resume", id], deepagents: (id) => ["dcode", "-r", id], droid: (id) => ["droid", "--resume", id], crush: (id) => ["crush", "--session", id], goose: (id) => ["goose", "session", "--resume", "--session-id", gooseOwnId(id)], gptme: (id) => ["gptme", "--name", id], cline: (id) => ["cline", "--id", id], codex: (id) => ["codex", "resume", id], copilot: (id) => ["copilot", `--resume=${id}`],
	gemini: (id) => ["gemini", "--resume", id], opencode: (id) => ["opencode", "--session", id], kilo: (id) => ["kilo", "--session", id], qwen: (id) => ["qwen", "--resume", id],
	hermes: (id) => ["hermes", "--resume", id], "grok-build": (id) => ["grok", "--resume", id], interpreter: (id) => ["interpreter", "resume", id], kimi: (id) => ["kimi", "--session", id], letta: (id) => ["letta", ...lettaResume(id)], llxprt: (id) => ["llxprt", "--continue", id], mastracode: (id) => ["mastracode", "resume", id], nanobot: (id) => ["nanobot", "agent", "-s", nanobotKey(id)], nanocoder: (id) => ["nanocoder", "--resume", id], omp: (id) => ["omp", "--resume", id], pi: (id) => ["pi", "--session", id], openhands: (id) => ["openhands", "--resume", id], vibe: (id) => ["vibe", "--resume", id],
};
/** How a tool starts in its own interface with a first prompt. Cline, Crush, Hermes Agent, Kimi Code, Letta Code, nanobot and Nanocoder cannot, or only without their interface. */
const plain = (program: string) => (prompt: string) => [program, prompt], flagged = (program: string, flag: string) => (prompt: string) => [program, flag, prompt];
const STARTS: Record<string, (prompt: string) => string[]> = {
	"claude-code": plain("claude"), codebuddy: plain("codebuddy"), codex: plain("codex"), copilot: flagged("copilot", "-i"), deepagents: flagged("dcode", "-m"), droid: plain("droid"), gemini: flagged("gemini", "-i"), goose: (prompt) => ["goose", "run", "-s", "-t", prompt],
	gptme: plain("gptme"), "grok-build": plain("grok"), interpreter: plain("interpreter"), kilo: flagged("kilo", "--prompt"), llxprt: flagged("llxprt", "-i"), mastracode: (prompt) => ["mastracode", "--new", "--tui-prompt", prompt], omp: plain("omp"), opencode: flagged("opencode", "--prompt"), openhands: flagged("openhands", "-t"), pi: plain("pi"), qwen: flagged("qwen", "-i"), vibe: plain("vibe"),
};
/** An id comes from the memory and ends up in a command: anything else than these characters gets none. */
const PLAIN_ID = /^[A-Za-z0-9][\w-]*$/;

interface Stored { session_id: string; client?: string | null; cwd?: string | null }

/** Null for a tool that cannot open a session by its id, such as Cursor and Zed. */
function resumeArgs(s: Stored): string[] | null {
	const client = s.client ?? "claude-code"; // stored before the memory knew other tools
	if (!Object.hasOwn(TOOLS, client) || !PLAIN_ID.test(s.session_id)) return null;
	// A folder with a line break or another control character could hide a part of the command.
	if (s.cwd && (!s.cwd.startsWith("/") || /\p{C}/u.test(s.cwd))) return null;
	return TOOLS[client](s.session_id);
}

/** The command for a person to paste. */
export function resumeCommand(s: Stored): string | null {
	const open = resumeArgs(s)?.join(" ");
	if (!open || !s.cwd) return open ?? null;
	return `cd ${/^[\w./-]+$/.test(s.cwd) ? s.cwd : `'${s.cwd.replace(/'/g, "'\\''")}'`} && ${open}`;
}

const TIMEOUT_MS = 10_000;

const PICKED_FROM = 10;
const day = (ts: string) => ts.slice(0, 16).replace("T", " ");
const short = (text: string | null | undefined) => [...clean(text ?? "").replace(/\s+/g, " ").trim()].slice(0, 100).join("") || "(no prompt)";

/** Lists the newest sessions, and asks for the number of one. Null when none was picked. `anywhere` takes those of every tool and machine. */
export async function pick(config: ClientConfig, words: string | undefined, filter: Record<string, string | undefined>, anywhere: boolean): Promise<string | null> {
	if (!(process.stdin.isTTY && process.stdout.isTTY)) throw new UsageError("--pick asks a question, which needs a terminal. List the sessions with: extra-memory sessions");
	const query = new URLSearchParams(Object.entries({ query: words, ...filter, ...(anywhere ? {} : { machine: MACHINE }), limit: "100" }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ query?: string; sessions: (Stored & { machine: string; project: string; last_ts: string; first_prompt: string | null })[] }>(config, `/x/sessions?${query}`, { timeoutMs: TIMEOUT_MS });
	if (words !== undefined && data.query === undefined) throw new OldMemoryError(); // before 2.86.0 it passes over the words
	const found = data.sessions.filter((s) => (anywhere ? s.client !== "note" : resumeArgs(s) !== null)).slice(0, PICKED_FROM);
	if (found.length === 0) throw new InputError(`No session ${anywhere ? "matches" : "that matches can be opened again on this machine"}.\nSee all sessions with: extra-memory sessions --project '*'`);
	warn(found.map((s, i) => `${String(i + 1).padStart(2)}  ${day(s.last_ts)}  ${anywhere ? `${s.machine} ` : ""}(${s.client ?? "claude-code"})  ${s.project}  ${short(s.first_prompt)}`).join("\n"));
	for (;;) {
		const answer = prompt(`Which one, 1 to ${found.length}? Enter alone picks none:`)?.trim();
		if (!answer) return null;
		const chosen = /^\d+$/.test(answer) ? found[Number(answer) - 1] : undefined;
		if (chosen) return chosen.session_id;
		warn(`There is no number ${answer} in the list.`);
	}
}

/** Starts the AI tool of the session given, or of the newest one of a project on this machine, in the folder of that session. */
export async function resume(config: ClientConfig, given: string | undefined, filter: Record<string, string | undefined>, dryRun: boolean) {
	if (!dryRun && !(process.stdin.isTTY && process.stdout.isTTY)) throw new UsageError("resume starts an AI tool, which needs a terminal. To only see the command, add --dry-run");
	let id = given;
	if (id === undefined) {
		const query = new URLSearchParams(Object.entries({ ...filter, machine: MACHINE, limit: "100" }).filter((e): e is [string, string] => e[1] !== undefined));
		const { sessions } = await api<{ sessions: Stored[] }>(config, `/x/sessions?${query}`, { timeoutMs: TIMEOUT_MS });
		id = sessions.find((s) => resumeArgs(s) !== null)?.session_id;
		if (id === undefined) throw new InputError("No session of this project on this machine can be opened again.\nSee all sessions with: extra-memory sessions");
	}
	const { session } = await api<{ session: Stored & { machine: string } }>(config, `/x/session?${new URLSearchParams({ id, limit: "1" })}`, { timeoutMs: TIMEOUT_MS });
	const args = resumeArgs(session), command = resumeCommand(session);
	if (args === null) throw new InputError(`This session cannot be opened again${session.client ? `, because it ran in ${session.client}` : ""}.\nRead it with: extra-memory session ${session.session_id}`);
	if (session.machine !== MACHINE) throw new InputError(`This session ran on ${session.machine}. Go on with it there: ${command}`);
	if (dryRun) return { data: { session_id: session.session_id, command, dry_run: true }, text: command! };
	if (session.cwd && !existsSync(session.cwd)) throw new InputError(`The folder of this session is gone: ${session.cwd}`);
	warn(`Starting: ${command}`);
	const code = await start(args, session.cwd);
	if (code !== 0) throw new InputError(`${args[0]} ended with exit code ${code}. It may not keep this session any more. Read it with: extra-memory session ${session.session_id}`);
	return { data: { session_id: session.session_id, command, dry_run: false }, text: `Ended. Go on again with: extra-memory resume ${session.session_id}` };
}

/** Runs an AI tool in this terminal until it ends. */
async function start(args: string[], cwd: string | null | undefined): Promise<number> {
	const program = Bun.which(args[0]!);
	if (program === null) throw new InputError(`${args[0]} is not installed, or not in your PATH`);
	const ignore = () => {}; // Ctrl+C is for the tool
	process.on("SIGINT", ignore);
	try {
		return await Bun.spawn([program, ...args.slice(1)], { cwd: cwd ?? undefined, stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited;
	} finally { process.off("SIGINT", ignore); }
}

/** Goes on with a session of any tool and machine in another AI tool, which gets a summary of it as its first prompt. */
export async function resumeIn(config: ClientConfig, tool: string, given: string | undefined, filter: Record<string, string | undefined>, dryRun: boolean) {
	const begin = Object.hasOwn(STARTS, tool) ? STARTS[tool] : Object.values(STARTS).find((args) => args("")[0] === tool); // `claude` is claude-code
	if (!begin) throw new UsageError(`--in does not know "${tool}", or it cannot be started with a prompt. Choose one of: ${Object.keys(STARTS).join(", ")}`);
	if (!dryRun && !(process.stdin.isTTY && process.stdout.isTTY)) throw new UsageError("resume starts an AI tool, which needs a terminal. To only see the command, add --dry-run");
	let id = given;
	if (id === undefined) {
		const query = new URLSearchParams(Object.entries({ ...filter, limit: "100" }).filter((e): e is [string, string] => e[1] !== undefined));
		id = (await api<{ sessions: Stored[] }>(config, `/x/sessions?${query}`, { timeoutMs: TIMEOUT_MS })).sessions.find((s) => s.client !== "note")?.session_id;
		if (id === undefined) throw new InputError("No session matches.\nSee all sessions with: extra-memory sessions --project '*'");
	}
	const { session, prompt } = await handoverOf(config, id);
	const args = begin(prompt), here = session.machine === MACHINE && session.cwd && existsSync(session.cwd) ? session.cwd : process.cwd();
	const quoted = (arg: string) => (/^[\w./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`);
	const data = { session_id: session.session_id, command: `cd ${quoted(clean(here))} && ${args.map(quoted).join(" ")}`, prompt, dry_run: dryRun };
	if (dryRun) return { data, text: data.command };
	warn(`Starting ${args[0]} in ${here}, to go on with session ${session.session_id}`);
	const code = await start(args, here);
	if (code !== 0) throw new InputError(`${args[0]} ended with exit code ${code}`);
	return { data, text: "Ended." };
}
