/** Runs the memory with the built-in database: in the foreground, or in the background from login on. */
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { api, loadConfig, STATE_DIR, type ClientConfig } from "../client/common";
import { passwordFrom } from "../server/encrypt";
import { InUseError } from "../server/db";
import { backupsToKeep } from "../server/transfer";
import { CLIENTS, install, run } from "./install";
import { UsageError } from "./usage";

const REPO = resolve(import.meta.dir, "..");
/** Where a new memory listens. An existing one keeps the address in client.json. */
const URL_DEFAULT = `http://127.0.0.1:${process.env.XM_PORT || 37791}`;
export const DATABASE = join(STATE_DIR, "db");
const BACKUPS = process.env.XM_BACKUP_DIR || join(STATE_DIR, "backups");
const LABEL = "com.extra-memory.server";
const COMMAND = [process.execPath, join(REPO, "cli", "main.ts"), "serve"];

const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unXml = (s: string) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
/** One word of a systemd command line: % and $ would be expanded there. */
const unitWord = (s: string) => `"${s.replace(/["\\]/g, "\\$&").replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;

/** Settings that the memory itself needs. The service file holds them, because it starts without the shell's variables. */
const SETTINGS = ["XM_BACKUP_DIR", "XM_BACKUP_KEEP", "XM_BACKUP_PASSWORD_FILE"];
type Env = Record<string, string>;

export const launchdPlist = (command: string[], log: string, env: Env = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${command.map((word) => `<string>${xml(word)}</string>`).join("")}</array>
${Object.keys(env).length > 0 ? `  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join("")}</dict>\n` : ""}  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`;
export const systemdUnit = (command: string[], env: Env = {}) => `[Unit]
Description=extra-memory: shared memory for AI coding tools

[Service]
ExecStart=${command.map(unitWord).join(" ")}
${Object.entries(env).map(([k, v]) => `Environment=${unitWord(`${k}=${v}`).replaceAll("$$", "$")}\n`).join("")}Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;

/** The settings in a service file: running setup again, as an update does, must not forget them. */
export function settingsIn(content: string): Env {
	const env: Env = {};
	for (const name of SETTINGS) {
		const plist = content.match(new RegExp(`<key>${name}</key><string>(.*?)</string>`))?.[1];
		const unit = content.match(new RegExp(`^Environment="${name}=(.*)"$`, "m"))?.[1];
		if (plist !== undefined) env[name] = unXml(plist);
		else if (unit !== undefined) env[name] = unit.replaceAll("%%", "%").replace(/\\(["\\])/g, "$1");
	}
	return env;
}

/** From this shell, else what the service has now. An empty value goes back to the default. */
async function settings(file: string): Promise<Env> {
	const now = existsSync(file) ? settingsIn(await Bun.file(file).text()) : {};
	return Object.fromEntries(SETTINGS.map((name) => [name, process.env[name] ?? now[name]]).filter(([, value]) => value));
}

interface Service { file: string; content: string; log: string; start: () => Promise<{ code: number; error: string }>; stop: () => Promise<unknown> }

/** launchd on macOS, systemd on Linux. Null when this machine has neither. */
async function service(): Promise<Service | null> {
	if (process.platform === "darwin") {
		const target = `gui/${process.getuid!()}`;
		const file = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
		const log = join(homedir(), "Library", "Logs", `${LABEL}.log`);
		const stop = async () => {
			await run(["launchctl", "bootout", `${target}/${LABEL}`]);
			// bootout returns before the job is gone; bootstrapping too early fails.
			for (let i = 0; i < 20 && (await run(["launchctl", "print", `${target}/${LABEL}`])).code === 0; i++) await Bun.sleep(500);
		};
		return { file, content: launchdPlist(COMMAND, log, await settings(file)), log, stop, start: async () => { await stop(); return run(["launchctl", "bootstrap", target, file]); } };
	}
	if (Bun.which("systemctl") === null || (await run(["systemctl", "--user", "show-environment"])).code !== 0) return null;
	const systemctl = (...args: string[]) => run(["systemctl", "--user", ...args]);
	const file = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user", "extra-memory.service");
	return { file, content: systemdUnit(COMMAND, await settings(file)), log: "journalctl --user -u extra-memory",
		stop: () => systemctl("disable", "--now", "extra-memory"),
		start: async () => {
			await systemctl("daemon-reload");
			const enabled = await systemctl("enable", "extra-memory");
			return enabled.code === 0 ? systemctl("restart", "extra-memory") : enabled;
		} };
}

const answers = (config: ClientConfig) => api(config, "/x/stats?since=1m", { timeoutMs: 3000 }).then(() => true, () => false);
const isRunning = (url: string) => fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

/** The database is an npm package, which only a machine that runs the memory needs. */
async function installPackages(): Promise<void> {
	if (existsSync(join(REPO, "node_modules", "@electric-sql", "pglite"))) return;
	const proc = Bun.spawn([process.execPath, "install", "--production", "--frozen-lockfile"], { cwd: REPO, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
	const error = await new Response(proc.stderr).text();
	if (await proc.exited !== 0) throw new Error(`Installing the database failed:\n${error.trim()}`);
}

/** Why the memory last stopped with an error, so that doctor can say it. The log is elsewhere on each system. */
export const STOPPED = join(STATE_DIR, "serve-error.json");
export async function whyStopped(file = STOPPED): Promise<string | null> {
	const why = await Bun.file(file).json().catch(() => null) as { at?: string; error?: string } | null;
	return why?.error ? `At ${String(why.at).slice(0, 16).replace("T", " ")} UTC it stopped with: ${why.error}` : null;
}

export async function serve(): Promise<void> {
	try {
		await serveHere();
	} catch (error) {
		// A second memory beside one that runs is no reason for the first one to be down.
		if (!(error instanceof InUseError)) await writeFile(STOPPED, JSON.stringify({ at: new Date().toISOString(), error: (error as Error).message }), { mode: 0o600 }).catch(() => {});
		throw error;
	}
}

async function serveHere(): Promise<void> {
	const config = await loadConfig();
	const { hostname, port, protocol } = new URL(config.url);
	if (protocol !== "http:" || !["127.0.0.1", "localhost"].includes(hostname) || !port) throw new Error(`"url" in client.json must be like ${URL_DEFAULT} to run the memory here, not ${config.url}`);
	const keep = backupsToKeep(process.env.XM_BACKUP_KEEP);
	await installPackages();
	const { serveBuiltIn } = await import("../server/main");
	await serveBuiltIn({ dir: DATABASE, backups: BACKUPS, keep, passwordFile: process.env.XM_BACKUP_PASSWORD_FILE || undefined, token: config.token, port: Number(port), started: () => rm(STOPPED, { force: true }) });
}

const createToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");

type Result = { data: { ok: boolean; [key: string]: unknown }; text: string };

export async function setup(dryRun: boolean): Promise<Result> {
	backupsToKeep(process.env.XM_BACKUP_KEEP);
	const passwordFile = process.env.XM_BACKUP_PASSWORD_FILE;
	if (passwordFile) {
		if (!isAbsolute(passwordFile)) throw new Error(`XM_BACKUP_PASSWORD_FILE must be a full path, not ${passwordFile}`);
		await passwordFrom(passwordFile);
	}
	const file = join(STATE_DIR, "client.json");
	const before = existsSync(file) ? await loadConfig() : null;
	const connect = async (lines: string[]): Promise<Result> => {
		if (!Object.values(CLIENTS).some((client) => client.found())) {
			return { data: { ok: true, dry_run: dryRun }, text: [...lines, "No supported AI tool was found. When there is one, run: extra-memory install"].join("\n") };
		}
		const tools = await install([], dryRun);
		return { data: { ...tools.data }, text: [...lines, tools.text].join("\n") };
	};
	if (before && !existsSync(DATABASE)) {
		if (await answers(before)) return connect([`The memory at ${before.url} already runs. Nothing new was set up.`]);
		throw new Error(`${file} points to a memory at ${before.url} that does not answer, so nothing was set up.\nIs it in Docker, or on another machine? Then start that. To begin a new memory here, move ${file} away first.`);
	}
	if (!before && await isRunning(URL_DEFAULT)) {
		throw new Error(`Something already answers at ${URL_DEFAULT}, but ${file} is missing. If it is your memory, put its "url" and "token" there.`);
	}
	const background = await service();
	if (dryRun) {
		return connect([before ? `would keep ${file} and the memory in ${DATABASE}` : `would create ${file} and a memory in ${DATABASE}`,
			background ? `would write ${background.file} and start the memory, now and at every login` : "would not start the memory: this machine has neither launchd nor systemd for users"]);
	}
	await installPackages();
	const config = before ?? { url: URL_DEFAULT, token: createToken() };
	if (!before) {
		await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
		await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
	}
	await mkdir(DATABASE, { recursive: true, mode: 0o700 }); // marks that this machine runs the memory
	if (!background) {
		return connect([`The memory is ready, but this machine has neither launchd nor systemd for users to start it.`,
			`Keep this running: ${COMMAND.map((word) => (/[^\w./-]/.test(word) ? `'${word}'` : word)).join(" ")}`]);
	}
	await mkdir(dirname(background.file), { recursive: true });
	await writeFile(background.file, background.content, { mode: 0o600 });
	const started = await background.start();
	if (started.code !== 0) throw new Error(`The memory could not be started: ${started.error}`);
	if (!await answersSoon(config, 180)) throw new Error(`The memory does not answer. ${await whyStopped() ?? ""}\nSee its log: ${background.log}`);
	const used = settingsIn(background.content);
	return connect([`The memory runs at ${config.url}, now and after every login. Its data is in ${DATABASE}`, `${used.XM_BACKUP_PASSWORD_FILE ? "An encrypted backup" : "A backup"} is made every day in ${used.XM_BACKUP_DIR ?? BACKUPS}`]);
}

/** Waits a minute, or longer on a slow machine, as long as the memory did not stop with an error. */
async function answersSoon(config: ClientConfig, seconds = 60): Promise<boolean> {
	for (let i = 0; i < seconds; i++) {
		if (await answers(config)) return true;
		if (i === 60) {
			if (await whyStopped()) return false;
			console.error("The memory is still starting. This can take a few minutes on a slow machine ...");
		}
		await Bun.sleep(1000);
	}
	return false;
}

/** Gives the memory another token, for when the old one may be known to someone. The old one stops working at once. */
export async function newToken(dryRun: boolean): Promise<Result> {
	const file = join(STATE_DIR, "client.json");
	if (process.env.XM_URL && process.env.XM_TOKEN) throw new UsageError("XM_TOKEN is set in this shell, so the token is not the one in client.json. Change it where it is set");
	if (!existsSync(DATABASE) || !existsSync(file)) throw new UsageError("this machine does not run a memory that setup started. Run this on the host. With Docker, change XM_TOKEN in .secrets.env instead");
	const before = await Bun.file(file).json() as ClientConfig, background = await service();
	if (!background || !existsSync(background.file)) throw new UsageError("the memory does not run in the background here, so it can't be restarted. Stop it, change \"token\" in client.json, and start it again");
	const after = ["Every other machine is refused until it has the new token: run ./box-connect.sh <ssh-host> again for each.", "Restart the AI tools that are open, because their MCP server still uses the old one."];
	if (dryRun) return { data: { ok: true, dry_run: true }, text: [`would put a new token in ${file} and restart the memory`, ...after].join("\n") };
	// Written beside it and moved: a full disk must not leave half a file.
	const write = async (config: ClientConfig) => {
		await writeFile(`${file}.new`, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
		await rename(`${file}.new`, file);
	};
	const config = { ...before, token: createToken() };
	await write(config);
	const started = await background.start();
	if (started.code !== 0 || !await answersSoon(config)) {
		await write(before);
		const why = started.error || (await whyStopped() ?? "");
		await background.start();
		const back = await answersSoon(before);
		throw new Error(`The memory did not start with the new token, so the old one is back${back ? "" : ", but it does not answer yet"}. ${why}\nSee its log: ${background.log}`);
	}
	return { data: { ok: true, dry_run: false }, text: ["The memory has a new token. The old one no longer works.", ...after].join("\n") };
}

/** Stops the background memory for good. Its data stays. */
export async function removeSetup(dryRun: boolean): Promise<Result> {
	const background = await service();
	if (!background || !existsSync(background.file)) return { data: { ok: true, removed: false }, text: "The memory is not set up to run in the background here." };
	if (!dryRun) { await background.stop(); await rm(background.file); await rm(STOPPED, { force: true }); }
	return { data: { ok: true, removed: !dryRun }, text: `${dryRun ? "would stop" : "Stopped"} the memory. Its data stays in ${DATABASE}` };
}
