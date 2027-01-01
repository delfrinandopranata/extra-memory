/** Shared client bits: config, project naming, API calls. Config: ~/.extra-memory/client.json {url, token}. */
import { existsSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { projectOf } from "../server/project";

export { projectOf };

/** Before 2.0.0 the project was called claude-extra-mem. Its folder is used until the upgrade script has copied it. */
export function stateDir(home = homedir()): string {
	const [current, old] = [join(home, ".extra-memory"), join(home, ".claude-extra-mem")];
	return !existsSync(join(current, "client.json")) && existsSync(join(old, "client.json")) ? old : current;
}
/** Where `install` puts the plugin of opencode. */
export const opencodeDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode");
export const opencodePlugin = () => join(opencodeDir(), "plugins", "extra-memory.js");
/** Kilo Code is built on opencode, and has the same folders under its own name. */
export const kiloDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kilo");
export const kiloPlugin = () => join(kiloDir(), "plugins", "extra-memory.js");
export const cursorHooks = () => join(homedir(), ".cursor", "hooks.json");
/** Whether `install` put our hook or plugin in this file. */
export function callsUs(file: string): boolean {
	try { return /extra-memory|client\/(cline-plugin|gptme-plugin|hook|letta-mod|mastracode-plugin|opencode|openclaw-plugin|pi-extension)\.(?:ts|py)/.test(readFileSync(file, "utf8")); } catch { return false; }
}
export const STATE_DIR = stateDir();
export const MACHINE = hostname().replace(/\.local$/, "");

export interface ClientConfig { url: string; token: string }

/** The Claude account running this process: CLAUDE_CONFIG_DIR's .claude.json, else ~/.claude.json. Null if unknown. */
export async function currentAccount(): Promise<string | null> {
	const dir = process.env.CLAUDE_CONFIG_DIR;
	const file = dir ? join(dir, ".claude.json") : join(homedir(), ".claude.json");
	try {
		const email = ((await Bun.file(file).json()) as { oauthAccount?: { emailAddress?: string } }).oauthAccount?.emailAddress;
		return typeof email === "string" && email.includes("@") ? email : null;
	} catch { return null; }
}

export async function loadConfig(): Promise<ClientConfig> {
	if (process.env.XM_URL && process.env.XM_TOKEN) return { url: process.env.XM_URL, token: process.env.XM_TOKEN };
	const config = await Bun.file(join(STATE_DIR, "client.json")).json() as ClientConfig;
	if (!config.url || !config.token) throw new Error(`${STATE_DIR}/client.json needs url and token`);
	return config;
}

/** "today" and "yesterday" become the start of that day on this machine, whose time zone the API does not know. Anything else stays as it is. */
export function dayStart<T>(value: T, now = new Date()): T | string {
	const day = typeof value === "string" ? ["today", "yesterday"].indexOf(value.trim().toLowerCase()) : -1;
	return day < 0 ? value : new Date(now.getFullYear(), now.getMonth(), now.getDate() - day).toISOString();
}

/** What to ask the API for the project of a folder. It knows the folders that hold projects; an older API uses `project`. */
export const projectAt = (cwd: string) => ({ project: projectOf(cwd), cwd });

export async function api<T>(config: ClientConfig, path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
	const res = await fetch(`${config.url}${path}`, {
		method: init.method ?? (init.body === undefined ? "GET" : "POST"),
		headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
		signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`${path} ${res.status}: ${text.slice(0, 300)}`);
	return JSON.parse(text) as T;
}
