/** Opens a stored session again in the AI tool where it ran, or goes on with it in another one. */
import { existsSync } from "node:fs";
import { api, MACHINE, type ClientConfig } from "../client/common";
import { warn } from "./print";
import { clip } from "../client/events";
import { gooseOwnId } from "../client/goose";
import { lettaResume } from "../client/letta";
import { InputError, UsageError } from "./usage";

/** The program and its arguments, for a session id. */
const TOOLS: Record<string, (id: string) => string[]> = {
	"claude-code": (id) => ["claude", "--resume", id], codebuddy: (id) => ["codebuddy", "--resume", id], droid: (id) => ["droid", "--resume", id], crush: (id) => ["crush", "--session", id], goose: (id) => ["goose", "session", "--resume", "--session-id", gooseOwnId(id)], cline: (id) => ["cline", "--id", id], codex: (id) => ["codex", "resume", id], copilot: (id) => ["copilot", `--resume=${id}`],
	gemini: (id) => ["gemini", "--resume", id], opencode: (id) => ["opencode", "--session", id], kilo: (id) => ["kilo", "--session", id], qwen: (id) => ["qwen", "--resume", id],
	"grok-build": (id) => ["grok", "--resume", id], interpreter: (id) => ["interpreter", "resume", id], kimi: (id) => ["kimi", "--session", id], letta: (id) => ["letta", ...lettaResume(id)], omp: (id) => ["omp", "--resume", id], pi: (id) => ["pi", "--session", id], openhands: (id) => ["openhands", "--resume", id], vibe: (id) => ["vibe", "--resume", id],
};
/** How a tool starts in its own interface with a first prompt. Cline, Crush, Kimi Code and Letta Code cannot, or only without their interface. */
const plain = (program: string) => (prompt: string) => [program, prompt], flagged = (program: string, flag: string) => (prompt: string) => [program, flag, prompt];
const STARTS: Record<string, (prompt: string) => string[]> = {
	"claude-code": plain("claude"), codebuddy: plain("codebuddy"), codex: plain("codex"), copilot: flagged("copilot", "-i"), droid: plain("droid"), gemini: flagged("gemini", "-i"), goose: (prompt) => ["goose", "run", "-s", "-t", prompt],
	"grok-build": plain("grok"), interpreter: plain("interpreter"), kilo: flagged("kilo", "--prompt"), omp: plain("omp"), opencode: flagged("opencode", "--prompt"), openhands: flagged("openhands", "-t"), pi: plain("pi"), qwen: flagged("qwen", "-i"), vibe: plain("vibe"),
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

interface Told extends Stored { machine: string; project: string; /** Its name, where it has one. */ first_prompt?: string | null }
interface Texts { session: Told; total: number; events: { text: string }[] }

/** Stored text in a prompt or a printed command: a control character could hide a part of it. */
const clean = (text: string) => text.replace(/[^\P{C}\n\t]/gu, "").trim();

/** The first prompt of the other tool: what was asked and answered last, and where the rest is. */
export function handover(s: Told, first: string, prompts: string[], replies: string[]): string {
	const about = clean(s.first_prompt || first).split("\n")[0]!.trim(), part = (title: string, texts: string[], most: number) => texts.flatMap((text) => ["", `${title}:`, clip(clean(text), most)]);
	return [`Go on with an earlier session: ${clip(about, 100)}`, "",
		`It ran in ${s.client ?? "claude-code"} on ${s.machine}, project ${s.project}, and is stored in extra-memory with the id ${s.session_id}.`,
		"Parts of it are below. Read the rest with the `session` tool of extra-memory, or with the command",
		`\`extra-memory session ${s.session_id}\`. It is a record of past work: files can have changed since.`,
		"Then say in a few lines where the work stands and what comes next, and wait for my answer.",
		...part("The first prompt was", first && !prompts.includes(first) ? [first] : [], 1500), ...part("An earlier prompt was", prompts.slice(0, -1), 1000), ...part("The last prompt was", prompts.slice(-1), 3000), ...part("The last reply was", replies, 6000)].join("\n");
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
	const read = (kind: string, offset: number, limit: number) => api<Texts>(config, `/x/session?${new URLSearchParams({ id: id!, kind, offset: String(offset), limit: String(limit), full: "true" })}`, { timeoutMs: TIMEOUT_MS });
	const last = async (kind: string, n: number, total: number) => (total === 0 ? [] : (await read(kind, Math.max(0, total - n), n)).events.map((e) => e.text));
	const [asked, answered] = await Promise.all([read("prompt", 0, 1), read("reply", 0, 1)]), { session } = asked;
	const prompt = handover(session, asked.events[0]?.text ?? "", await last("prompt", 4, asked.total), await last("reply", 1, answered.total));
	const args = begin(prompt), here = session.machine === MACHINE && session.cwd && existsSync(session.cwd) ? session.cwd : process.cwd();
	const quoted = (arg: string) => (/^[\w./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`);
	const data = { session_id: session.session_id, command: `cd ${quoted(clean(here))} && ${args.map(quoted).join(" ")}`, prompt, dry_run: dryRun };
	if (dryRun) return { data, text: data.command };
	warn(`Starting ${args[0]} in ${here}, to go on with session ${session.session_id}`);
	const code = await start(args, here);
	if (code !== 0) throw new InputError(`${args[0]} ended with exit code ${code}`);
	return { data, text: "Ended." };
}
