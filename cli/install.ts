/** Connects AI tools to this copy of the repository: hooks where the tool has them, and the MCP server. */
import { existsSync } from "node:fs";
import { mkdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..");
const BUN = process.execPath;
const SERVER = join(REPO, "mcp", "server.ts");
const NAME = "extra-memory";
/** The name before 2.0.0. Its hooks and MCP server are replaced. */
const OLD_NAME = "claude-extra-mem";

type Mode = "session-start" | "prompt" | "stop";
type Hooks = Record<string, Mode>;
interface Hook { type?: string; command?: string; timeout?: number }
interface Group { matcher?: string; hooks?: Hook[] }
export interface Settings { hooks?: Record<string, Group[]>; [key: string]: unknown }

const CLAUDE_HOOKS: Hooks = { SessionStart: "session-start", UserPromptSubmit: "prompt", Stop: "stop" };
const GEMINI_HOOKS: Hooks = { SessionStart: "session-start", BeforeAgent: "prompt", AfterAgent: "stop" };

/** Matches a hook command of any copy of this repository. */
const hookPattern = (mode: Mode) => new RegExp(`(?:${NAME}|${OLD_NAME})/client/hook\\.ts["']? ${mode}(?: --client \\w+)?\\s*$`);

/** Double-quoted for a shell, with the home folder as $HOME: settings may be synced between macOS and Linux. */
export function shellPath(path: string, home = homedir()): string {
	const inHome = path.startsWith(`${home}/`);
	const escaped = (inHome ? path.slice(home.length) : path).replace(/["$`\\]/g, "\\$&");
	return `"${inHome ? "$HOME" : ""}${escaped}"`;
}

export interface HookSet { hooks: Hooks; client?: "codex" | "gemini"; timeout: number }

const hookCommand = (repo: string, mode: Mode, client: HookSet["client"], home?: string) =>
	`${shellPath(join(repo, "client", "hook.ts"), home)} ${mode}${client ? ` --client ${client}` : ""}`;

/** The settings with each hook registered exactly once. Everything else, other hooks included, stays as it is. */
export function withHooks(settings: Settings, set: HookSet, bun: string, repo: string, home = homedir()): { settings: Settings; changed: string[] } {
	const next = structuredClone(settings);
	const changed: string[] = [];
	next.hooks ??= {};
	for (const [event, mode] of Object.entries(set.hooks)) {
		const command = `${shellPath(bun, home)} ${hookCommand(repo, mode, set.client, home)}`;
		const groups = (next.hooks[event] ??= []);
		const pattern = hookPattern(mode);
		const isOurs = (h: Hook) => typeof h.command === "string" && (h.command === command || pattern.test(h.command));
		const ours = groups.flatMap((g) => (g.hooks ?? []).filter(isOurs));
		if (ours.length === 1 && ours[0].command === command) continue;
		changed.push(event);
		if (ours.length === 0) { groups.push({ hooks: [{ type: "command", timeout: set.timeout, command }] }); continue; }
		ours[0].command = command;
		// Two copies would recall and store everything twice: keep the first.
		for (const g of groups) if (g.hooks) g.hooks = g.hooks.filter((h) => !isOurs(h) || h === ours[0]);
		next.hooks[event] = groups.filter((g) => !g.hooks || g.hooks.length > 0);
	}
	return { settings: next, changed };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function readJson(file: string): Promise<{ text: string | null; settings: Settings }> {
	const text = await Bun.file(file).text().catch((error) => { if (error.code === "ENOENT") return null; throw error; });
	if (text === null || !text.trim()) return { text, settings: {} };
	let settings: unknown;
	try { settings = JSON.parse(text); } catch { throw new Error(`${file} is not valid JSON (comments are not supported). Nothing in it was changed`); }
	const hooks = isObject(settings) ? settings.hooks : null;
	if (!isObject(settings) || (hooks !== undefined && (!isObject(hooks) || Object.values(hooks).some((v) => Array.isArray(v) && !v.every(isObject))))) {
		throw new Error(`${file} does not have the expected form. Nothing in it was changed`);
	}
	return { text, settings: settings as Settings };
}

/** Rewrites a JSON file, with a backup, only when `change` changes something. A linked file stays a link. */
async function editJson(link: string, dryRun: boolean, change: (settings: Settings) => Settings): Promise<string[]> {
	const file = await realpath(link).catch(() => link);
	const { text, settings } = await readJson(file);
	const next = change(settings);
	if (Bun.deepEquals(next, settings)) return [`${file} is already right`];
	if (dryRun) return [`would change ${file}`];
	await mkdir(dirname(file), { recursive: true });
	const mode = text === null ? 0o600 : (await stat(file)).mode & 0o777;
	const backup = `${file}.bak-${NAME}`;
	if (text !== null) await writeFile(backup, text, { mode });
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode });
	await rename(tmp, file);
	return [`changed ${file}${text === null ? "" : ` (the old file is ${backup})`}`];
}

/** Sets this MCP server under `key`, and removes the one with the old name. */
function withServer(settings: Settings, key: string, entry: Record<string, unknown>): Settings {
	const servers = settings[key] ?? {};
	if (!isObject(servers)) throw new Error(`"${key}" does not have the expected form. Nothing in it was changed`);
	const { [OLD_NAME]: _, ...rest } = servers;
	return { ...settings, [key]: { ...rest, [NAME]: { ...(isObject(rest[NAME]) ? rest[NAME] : {}), ...entry } } };
}

async function run(command: string[]): Promise<{ code: number; error: string }> {
	const proc = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
	const error = (await new Response(proc.stderr).text()).trim();
	return { code: await proc.exited, error };
}

/** Registers the MCP server with a tool's own command. `remove` commands may fail: there was nothing to remove. */
async function byCommand(dryRun: boolean, program: string, remove: string[][], add: string[]): Promise<string[]> {
	if (Bun.which(program) === null) return [`the ${program} command was not found, so the MCP server is not registered. Install it, then run this again`];
	if (dryRun) return [`would register the MCP server with ${program}`];
	for (const args of remove) await run([program, ...args]);
	const { code, error } = await run([program, ...add]);
	if (code !== 0) throw new Error(`"${program} ${add.slice(0, 2).join(" ")}" failed: ${error}`);
	return ["registered the MCP server"];
}

interface Client {
	label: string;
	found: () => boolean;
	hooks?: HookSet & { file: () => string };
	install: (dryRun: boolean) => Promise<string[]>;
}

const inHome = (...parts: string[]) => join(homedir(), ...parts);
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || inHome(".claude");
const codexDir = () => process.env.CODEX_HOME || inHome(".codex");
const opencodeDir = () => join(process.env.XDG_CONFIG_HOME || inHome(".config"), "opencode");
const has = (program: string) => Bun.which(program) !== null;
const STDIO = { command: BUN, args: [SERVER] };

const installHooks = (set: HookSet & { file: () => string }, dryRun: boolean) =>
	editJson(set.file(), dryRun, (s) => withHooks(s, set, BUN, REPO).settings);

const claudeHooks = { hooks: CLAUDE_HOOKS, timeout: 5, file: () => join(claudeDir(), "settings.json") };
const codexHooks = { hooks: CLAUDE_HOOKS, client: "codex" as const, timeout: 5, file: () => join(codexDir(), "hooks.json") };
const geminiHooks = { hooks: GEMINI_HOOKS, client: "gemini" as const, timeout: 5000, file: () => inHome(".gemini", "settings.json") }; // milliseconds

export const CLIENTS: Record<string, Client> = {
	"claude-code": {
		label: "Claude Code",
		found: () => has("claude") || existsSync(claudeDir()),
		hooks: claudeHooks,
		install: async (dryRun) => [...await installHooks(claudeHooks, dryRun),
			...await byCommand(dryRun, "claude", [OLD_NAME, NAME].map((name) => ["mcp", "remove", "--scope", "user", name]),
				["mcp", "add", "--scope", "user", NAME, "--", BUN, SERVER])],
	},
	codex: {
		label: "Codex CLI",
		found: () => has("codex") || existsSync(codexDir()),
		hooks: codexHooks,
		install: async (dryRun) => [...await installHooks(codexHooks, dryRun),
			...await byCommand(dryRun, "codex", [["mcp", "remove", OLD_NAME]], ["mcp", "add", NAME, "--", BUN, SERVER]),
			"Codex runs new hooks only after you trust them: start codex and type /hooks"],
	},
	gemini: {
		label: "Gemini CLI",
		found: () => has("gemini") || existsSync(geminiHooks.file()),
		hooks: geminiHooks,
		install: (dryRun) => editJson(geminiHooks.file(), dryRun, (s) => withServer(withHooks(s, geminiHooks, BUN, REPO).settings, "mcpServers", STDIO)),
	},
	cursor: {
		label: "Cursor",
		found: () => existsSync(inHome(".cursor")),
		install: (dryRun) => editJson(inHome(".cursor", "mcp.json"), dryRun, (s) => withServer(s, "mcpServers", { type: "stdio", ...STDIO })),
	},
	vscode: {
		label: "VS Code",
		found: () => has("code"),
		install: (dryRun) => byCommand(dryRun, "code", [], ["--add-mcp", JSON.stringify({ name: NAME, type: "stdio", ...STDIO })]),
	},
	opencode: {
		label: "opencode",
		found: () => has("opencode") || existsSync(opencodeDir()),
		install: async (dryRun) => {
			const commented = join(opencodeDir(), "opencode.jsonc");
			if (existsSync(commented)) throw new Error(`${commented} may hold comments, so it was not changed. Add the server by hand: see docs/how-to/connect-an-ai-tool.md`);
			return editJson(join(opencodeDir(), "opencode.json"), dryRun, (s) => withServer(s, "mcp", { type: "local", command: [BUN, SERVER], enabled: true }));
		},
	},
};

/** For each tool found on this machine that has hooks: the hook events that are not registered. */
export async function missingHooks(): Promise<{ found: string[]; problems: string[] }> {
	const found = Object.entries(CLIENTS).filter(([, c]) => c.found());
	const problems: string[] = [];
	for (const [name, { label, hooks }] of found) {
		if (!hooks) continue;
		try {
			const { settings } = await readJson(hooks.file());
			const missing = Object.entries(hooks.hooks).filter(([event, mode]) => {
				const groups = settings.hooks?.[event];
				return !(Array.isArray(groups) ? groups : []).some((g) => (g.hooks ?? []).some((h) =>
					typeof h.command === "string" && (h.command.endsWith(hookCommand(REPO, mode, hooks.client)) || hookPattern(mode).test(h.command))));
			}).map(([event]) => event);
			if (missing.length > 0) problems.push(`${label} does not run these hooks: ${missing.join(", ")}. Add them with: ${NAME} install ${name}`);
		} catch (error) { problems.push(`${label}: ${(error as Error).message}`); }
	}
	return { found: found.map(([name]) => name), problems };
}

/** Connects the named tools, or every tool found. One that fails does not stop the others; `ok` is then false. */
export async function install(names: string[], dryRun: boolean): Promise<{ data: { ok: boolean; [key: string]: unknown }; text: string }> {
	const chosen = names.length > 0 ? [...new Set(names)] : Object.keys(CLIENTS).filter((name) => CLIENTS[name].found());
	if (chosen.length === 0) throw new Error(`No supported AI tool was found. Name one to connect it anyway: ${Object.keys(CLIENTS).join(", ")}`);
	const results = [];
	for (const name of chosen) {
		try { results.push({ client: name, ok: true, steps: await CLIENTS[name].install(dryRun) }); }
		catch (error) { results.push({ client: name, ok: false, steps: [(error as Error).message] }); }
	}
	const lines = results.flatMap((r) => [`${CLIENTS[r.client].label}${r.ok ? "" : ": failed"}`, ...r.steps.map((s) => `  ${s}`)]);
	if (!dryRun) lines.push(`New sessions use this. Check the connection with: ${NAME} doctor`);
	return { data: { ok: results.every((r) => r.ok), dry_run: dryRun, clients: results }, text: lines.join("\n") };
}
