/** Disconnects AI tools: takes out what `install` put in, and nothing else. */
import { existsSync } from "node:fs";
import { rm, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { aiderConfig } from "../client/aider";
import { clineMcp, clinePlugin } from "../client/cline";
import { codebuddyDir } from "../client/codebuddy";
import { interpreterDir } from "../client/codex";
import { callsUs, kiloDir, kiloPlugin, opencodeDir, opencodePlugin } from "../client/common";
import { copilotDir } from "../client/copilot";
import { disconnected, setDisconnected } from "../client/disconnected";
import { deepagentsDir } from "../client/deepagents";
import { droidDir } from "../client/droid";
import { gooseConfig, gooseHooks, goosePluginDir } from "../client/goose";
import { gptmeConfig, gptmePlugin, gptmePluginDir } from "../client/gptme";
import { grokDir } from "../client/grok";
import { hermesConfig } from "../client/hermes";
import { kimiDir } from "../client/kimi";
import { lettaMod } from "../client/letta";
import { mastracodeDir, mastracodePlugin, mastracodePlugins } from "../client/mastracode";
import { nanobotConfig, nanobotSkill } from "../client/nanobot";
import { nanocoderDir } from "../client/nanocoder";
import { openclawPluginDir } from "../client/openclaw";
import { openhandsDir } from "../client/openhands";
import { ompDir, ompExtension, piDir, piExtension } from "../client/pi";
import { xumDir } from "../client/xum";
import { cutTop, cutYaml, cutYamlItems } from "./yaml";
import { CLIENTS, claudeDesktopDir, codexDir, editFile, type Group, type HookSet, hooksOf, hooksWithin, isBare, isObject, isOurHook, NAME, OLD_NAME, readJson, readText, run, type Settings, tomlHooks, zedSettings } from "./install";

/** Where the MCP server stands: in which file, and under which setting. A tool that keeps it elsewhere has a command for it. */
interface Parts { server?: [file: string, key: string]; commands?: string[][]; /** Files that are ours alone. */ files?: string[]; /** Any other file with something of ours in it. */ other?: [file: string, without: (text: string, file: string) => string] }

const inHome = (...parts: string[]) => join(homedir(), ...parts);
const vscodeMcp = () => join(process.platform === "darwin" ? inHome("Library", "Application Support") : process.env.XDG_CONFIG_HOME || inHome(".config"), "Code", "User", "mcp.json");
const opencodeMcp = (name: string, dir: string) => { const commented = join(dir, `${name}.jsonc`); return existsSync(commented) ? commented : join(dir, `${name}.json`); };

export const PARTS: Record<string, () => Parts> = {
	"claude-code": () => ({ commands: [OLD_NAME, NAME].map((name) => ["claude", "mcp", "remove", "--scope", "user", name]) }),
	codex: () => ({ server: [join(codexDir(), "config.toml"), "mcp_servers"] }),
	interpreter: () => ({ server: [join(interpreterDir(), "config.toml"), "mcp_servers"] }),
	gemini: () => ({ server: [CLIENTS.gemini.hooks!.file(), "mcpServers"] }),
	"grok-build": () => ({ files: [CLIENTS["grok-build"].hooks!.file()], server: [join(grokDir(), "config.toml"), "mcp_servers"] }),
	llxprt: () => ({ server: [CLIENTS.llxprt.hooks!.file(), "mcpServers"] }),
	qwen: () => ({ server: [CLIENTS.qwen.hooks!.file(), "mcpServers"] }),
	kimi: () => ({ server: [join(kimiDir(), "mcp.json"), "mcpServers"] }),
	nanocoder: () => ({ server: [join(nanocoderDir(), ".mcp.json"), "mcpServers"] }),
	vibe: () => ({ commands: [OLD_NAME, NAME].map((name) => ["vibe", "mcp", "remove", name]) }),
	pi: () => ({ files: [piExtension()], server: [join(piDir(), "mcp.json"), "mcpServers"] }),
	letta: () => ({ files: [lettaMod()] }),
	mastracode: () => ({ files: [mastracodePlugin(), join(dirname(mastracodePlugin()), "package.json")], server: [join(mastracodeDir(), "mcp.json"), "mcpServers"], other: [mastracodePlugins(), withoutPlugin] }),
	omp: () => ({ files: [ompExtension()], server: [join(ompDir(), "mcp.json"), "mcpServers"] }),
	cline: () => ({ files: [clinePlugin()], server: [clineMcp(), "mcpServers"] }),
	codebuddy: () => ({ server: [join(codebuddyDir(), ".mcp.json"), "mcpServers"] }),
	deepagents: () => ({ server: [join(deepagentsDir(), ".mcp.json"), "mcpServers"] }),
	droid: () => ({ server: [join(droidDir(), "mcp.json"), "mcpServers"] }),
	aider: () => ({ other: [aiderConfig(), withoutAider] }),
	crush: () => ({ server: [CLIENTS.crush.hooks!.file(), "mcp"] }),
	goose: () => ({ files: [gooseHooks(), join(goosePluginDir(), "plugin.json")], server: [gooseConfig(), "extensions"] }),
	gptme: () => ({ files: [gptmePlugin(), join(gptmePluginDir(), "__init__.py")], other: [gptmeConfig(), withoutGptme] }),
	openhands: () => ({ server: [join(openhandsDir(), "mcp.json"), "mcpServers"] }),
	hermes: () => ({ server: [hermesConfig(), "mcp_servers"] }),
	openclaw: () => ({ commands: [["openclaw", "plugins", "uninstall", "--force", "--keep-files", NAME], ...[OLD_NAME, NAME].map((name) => ["openclaw", "mcp", "unset", name])],
		files: ["index.js", "openclaw.plugin.json", "package.json"].map((name) => join(openclawPluginDir(), name)) }),
	cursor: () => ({ server: [inHome(".cursor", "mcp.json"), "mcpServers"] }),
	vscode: () => ({ files: [CLIENTS.vscode.hooks!.file()], server: [vscodeMcp(), "servers"] }),
	opencode: () => ({ files: [opencodePlugin()], server: [opencodeMcp("opencode", opencodeDir()), "mcp"] }),
	kilo: () => ({ files: [kiloPlugin()], server: [opencodeMcp("kilo", kiloDir()), "mcp"] }),
	copilot: () => ({ files: [CLIENTS.copilot.hooks!.file()], server: [join(copilotDir(), "mcp-config.json"), "mcpServers"] }),
	"claude-desktop": () => ({ server: [join(claudeDesktopDir(), "claude_desktop_config.json"), "mcpServers"] }),
	nanobot: () => ({ files: [nanobotSkill()], other: [nanobotConfig(), withoutNanobot] }),
	xum: () => ({ server: [join(xumDir(), "mcp.jsonc"), "servers"] }),
	zed: () => ({ server: [zedSettings(), "context_servers"] }),
};
/** These two share their hooks and their session files. */
const SHARED: Record<string, string> = { vscode: "copilot", copilot: "vscode" };

const byHand = (file: string) => new Error(`${file} could not be changed safely. Remove ${NAME} from it by hand. Nothing in it was changed`);
const without = (object: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

/** The settings without our hooks. An event or a list that held nothing else goes too. */
export function withoutHooks(settings: Settings, set: HookSet): Settings {
	if (set.within) {
		if (!isObject(settings[set.within])) return settings;
		return { ...settings, [set.within]: withoutHooks(hooksWithin(settings, set.within), { ...set, within: undefined }) };
	}
	const bare = isBare(settings, set), all = (bare ? settings : settings.hooks ?? {}) as Record<string, Group[]>;
	let changed = false;
	const left = Object.entries(all).flatMap(([event, groups]) => {
		if (!Array.isArray(groups) || !groups.some((g) => isObject(g) && hooksOf(g).some((h) => isOurHook(h.command, set.client)))) return [[event, groups] as const];
		changed = true;
		const others = groups.flatMap((g) => {
			if (!g.hooks) return isOurHook(g.command, set.client) ? [] : [g];
			const hooks = g.hooks.filter((h) => !isOurHook(h.command, set.client));
			return hooks.length === g.hooks.length ? [g] : hooks.length > 0 ? [{ ...g, hooks }] : [];
		});
		return others.length > 0 ? [[event, others] as const] : [];
	});
	if (!changed) return settings;
	if (bare) return Object.fromEntries(left) as Settings;
	return left.length > 0 ? { ...settings, hooks: Object.fromEntries(left) } : without(settings, "hooks") as Settings;
}

function withoutServer(settings: Settings, key: string): Settings {
	const servers = settings[key];
	if (!isObject(servers) || (servers[NAME] === undefined && servers[OLD_NAME] === undefined)) return settings;
	return { ...settings, [key]: without(servers, NAME, OLD_NAME) };
}

/** A JSON file with comments without our server under `key`. Only its own text goes, so that every comment stays. */
export function withoutCommented(text: string, key: string, file: string): string {
	let before: unknown;
	try { before = Bun.JSONC.parse(text); } catch { throw byHand(file); }
	if (!isObject(before)) return text;
	const wanted = withoutServer(before, key);
	if (wanted === before) return text;
	let next = text;
	for (const name of [NAME, OLD_NAME]) next = cutEntry(next, key, name);
	let same = false;
	try { same = Bun.deepEquals(Bun.JSONC.parse(next), wanted); } catch { /* said below */ }
	if (!same) throw byHand(file);
	return next;
}

/** Cuts the entry `name` out of the object under `key`, with its comma and its line. */
function cutEntry(text: string, key: string, name: string): string {
	const path: string[] = [];
	let last = "", expectKey = false, from = -1, comma = -1;
	for (const m of text.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|[{}[\],:]/g)) {
		const token = m[0], inside = path.length === 2 && path[1] === key;
		if (from >= 0 && inside && (token === "," || token === "}")) {
			const space = text.slice(0, from).match(/\n?[ \t]*$/)![0].length;
			if (token === ",") return text.slice(0, from - space) + text.slice(m.index + 1);
			const end = text.slice(0, m.index).trimEnd().length; // the last entry: the comma before it goes instead
			return comma >= 0 ? text.slice(0, comma) + text.slice(comma + 1, from - space) + text.slice(end) : text.slice(0, from - space) + text.slice(end);
		}
		if (token === "{" || token === "[") { path.push(last); last = ""; expectKey = token === "{"; }
		else if (token === "}" || token === "]") { path.pop(); expectKey = false; }
		else if (token === ",") { last = ""; expectKey = true; if (inside) comma = m.index; }
		else if (token === ":") expectKey = false;
		else if (token.startsWith('"') && expectKey) {
			last = JSON.parse(token) as string;
			if (inside && last === name) from = m.index;
		}
	}
	return text;
}

/** A TOML file without our hooks and our MCP server. Whole tables go, and the comments around them stay. */
export function withoutTables(text: string, file: string, hooks: boolean, servers: boolean, client?: HookSet["client"]): string {
	const old = hooks ? tomlHooks(text, file) : []; // Codex keeps something else under that name
	let settings: Record<string, unknown>;
	try { settings = Bun.TOML.parse(text) as typeof settings; } catch { throw byHand(file); }
	const wanted: Record<string, unknown> = { ...settings };
	if (hooks && old.some((h) => isOurHook(h.command, client))) wanted.hooks = old.filter((h) => !isOurHook(h.command, client));
	const list = settings.mcp_servers;
	if (servers && isObject(list) && (NAME in list || OLD_NAME in list)) wanted.mcp_servers = without(list, NAME, OLD_NAME);
	if (Bun.deepEquals(wanted, settings)) return text;
	const blocks = text.split(/^(?=[ \t]*\[)/m);
	const isOurs = (block: string) => {
		let table: { hooks?: unknown; mcp_servers?: unknown };
		try { table = Bun.TOML.parse(block) as typeof table; } catch { return false; } // the middle of a list
		if (hooks && Array.isArray(table.hooks)) return isObject(table.hooks[0]) && isOurHook(table.hooks[0].command, client);
		const names = servers && isObject(table.mcp_servers) ? Object.keys(table.mcp_servers) : [];
		return names.length > 0 && names.every((name) => name === NAME || name === OLD_NAME);
	};
	const next = blocks.map((block, i) => {
		if (i === 0 && !/^[ \t]*\[/.test(block)) return block;
		if (!isOurs(block)) return block;
		const after = block.match(/(?:^[ \t]*#[^\n]*\n|^[ \t]*\n)*(?![\s\S])/m)![0]; // comments above the next table
		return after.trim() ? after.replace(/^\n+/, "") : "";
	}).join("").replace(/\n{2,}$/, "\n");
	const tidy = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([key, v]) => !((key === "hooks" && Array.isArray(v) && v.length === 0) || (key === "mcp_servers" && isObject(v) && Object.keys(v).length === 0))));
	let same = false;
	try { same = Bun.deepEquals(tidy(Bun.TOML.parse(next) as Record<string, unknown>), tidy(wanted)); } catch { /* said below */ }
	if (!same) throw byHand(file);
	return next;
}

/** A YAML file without our hooks, and without our MCP server under `key`. */
export function withoutYaml(text: string, file: string, set: HookSet | undefined, key: string | undefined): string {
	let settings: Record<string, unknown> | null;
	try { settings = Bun.YAML.parse(text) as typeof settings; } catch { throw byHand(file); }
	if (!isObject(settings)) return text;
	const wanted = { ...settings };
	let next = text;
	const isOurs = (hook: unknown) => isObject(hook) && isOurHook(hook.command, set?.client);
	if (set && isObject(settings.hooks) && Object.values(settings.hooks).some((list) => Array.isArray(list) && list.some(isOurs))) {
		wanted.hooks = Object.fromEntries(Object.entries(settings.hooks).map(([event, list]) => [event, Array.isArray(list) && list.some(isOurs) ? list.filter((h) => !isOurs(h)) : list] as const)
			.filter(([event, list]) => list === (settings.hooks as Record<string, unknown>)[event] || (list as unknown[]).length > 0));
		next = cutYamlItems(next, "hooks", isOurs);
	}
	const servers = key && settings[key];
	if (key && isObject(servers) && servers[NAME] !== undefined) {
		wanted[key] = without(servers, NAME);
		next = cutYaml(next, key, NAME);
	}
	if (next === text && Bun.deepEquals(wanted, settings)) return text;
	let same = false;
	try { same = Bun.deepEquals(Bun.YAML.parse(next), wanted); } catch { /* said below */ }
	if (!same) throw byHand(file);
	return next;
}

/** Aider's settings without our command, which has to stand alone to be taken out. */
export function withoutAider(text: string, file: string): string {
	let settings: Record<string, unknown> | null;
	try { settings = Bun.YAML.parse(text) as typeof settings; } catch { throw byHand(file); }
	const command = isObject(settings) ? settings["notifications-command"] : null;
	if (!isObject(settings) || !/stop --client aider\b/.test(String(command))) return text;
	if (!/^("[^"]*"|\S+) ("[^"]*"|\S+) stop --client aider$/.test(String(command))) throw byHand(file);
	const next = cutTop(cutTop(text, "notifications-command"), "notifications");
	if (!Bun.deepEquals(Bun.YAML.parse(next) ?? {}, without(settings, "notifications-command", "notifications"))) throw byHand(file);
	return next;
}

/** LLxprt runs hooks only when they are switched on, which install does. With no hook left, that goes too. */
function withoutSwitch(settings: Settings): Settings {
	if (settings.hooks || !isObject(settings.hooksConfig) || settings.hooksConfig.enabled !== true) return settings;
	const left = without(settings.hooksConfig, "enabled");
	return (Object.keys(left).length > 0 ? { ...settings, hooksConfig: left } : without(settings, "hooksConfig")) as Settings;
}

/** Mastra Code's list of plugins without ours. */
export function withoutPlugin(text: string, file: string): string {
	let list: unknown;
	try { list = JSON.parse(text); } catch { throw byHand(file); }
	if (!isObject(list) || !isObject(list.plugins) || !(NAME in list.plugins)) return text;
	return `${JSON.stringify({ ...list, plugins: without(list.plugins, NAME) }, null, 2)}\n`;
}

/** nanobot's settings without our MCP server. */
function withoutNanobot(text: string): string {
	const settings = JSON.parse(text) as Settings & { tools?: unknown }, { tools } = settings;
	if (!isObject(tools) || !isObject(tools.mcpServers) || !(NAME in tools.mcpServers)) return text;
	const servers = without(tools.mcpServers, NAME), left = Object.keys(servers).length > 0 ? { ...tools, mcpServers: servers } : without(tools, "mcpServers");
	return `${JSON.stringify(Object.keys(left).length > 0 ? { ...settings, tools: left } : without(settings, "tools"), null, 2)}\n`;
}

/** gptme's settings without our plugin and MCP server. A table that only held these goes too. */
export function withoutGptme(text: string, file: string, dir = gptmePluginDir()): string {
	type Gptme = { plugins?: { paths?: unknown; enabled?: unknown }; mcp?: { enabled?: unknown; servers?: unknown } };
	const read = (toml: string) => Bun.TOML.parse(toml) as Gptme, ours = (s: unknown) => isObject(s) && s.name === NAME;
	let settings: Gptme;
	try { settings = read(text); } catch { throw byHand(file); }
	const wanted = structuredClone(settings);
	let next = text;
	const cut = (what: RegExp) => { next = next.replace(what, ""); };
	for (const [key, value] of [["paths", dir], ["enabled", "extra_memory"]] as const) {
		const list = wanted.plugins?.[key];
		if (!Array.isArray(list) || !list.includes(value)) continue;
		const quoted = JSON.stringify(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		cut(list.length === 1 && key === "paths" ? new RegExp(`^[ \\t]*paths[ \\t]*=[ \\t]*\\[\\s*${quoted}\\s*,?\\s*\\][^\\n]*\\n?`, "m") : new RegExp(`(?<=^[ \\t]*${key}[ \\t]*=[ \\t]*\\[[^\\]]*)${quoted}[ \\t]*(?:,[ \\t]*)?`, "m"));
		wanted.plugins![key] = list.filter((v) => v !== value);
		if (key === "paths" && list.length === 1) delete wanted.plugins!.paths;
	}
	const { mcp } = wanted;
	if (mcp && Array.isArray(mcp.servers) && mcp.servers.some(ours)) {
		const left = mcp.servers.filter((s) => !ours(s));
		next = next.split(/^(?=[ \t]*\[)/m).filter((block) => { try { const s = read(block).mcp?.servers; return !(Array.isArray(s) && s.length === 1 && ours(s[0])); } catch { return true; } }).join("");
		if (left.length > 0) mcp.servers = left;
		else {
			delete mcp.servers;
			if (mcp.enabled === true) { cut(/(?<=^\[mcp\][^\n]*\n)enabled = true\n/m); delete mcp.enabled; }
		}
	}
	if (next === text) return text;
	for (const table of ["plugins", "mcp"] as const) if (wanted[table] && Object.keys(wanted[table]).length === 0) { cut(new RegExp(`^\\[${table}\\][ \\t]*\\n\\s*`, "m")); delete wanted[table]; }
	next = next.replace(/\n{2,}$/, "\n");
	let same = false;
	try { same = Bun.deepEquals(read(next), wanted); } catch { /* said below */ }
	if (!same) throw byHand(file);
	return next;
}

/** Changes one file that holds our hooks, our MCP server or both. A file that is not there stays so. */
async function clean(file: string, set: HookSet | undefined, key: string | undefined, dryRun: boolean): Promise<string[]> {
	if (!existsSync(file)) return [];
	const steps = await editFile(file, dryRun, async (path) => {
		const text = await readText(path) ?? "";
		if (!text.trim()) return { text, next: text };
		if (file.endsWith(".toml")) return { text, next: withoutTables(text, path, set !== undefined, key !== undefined, set?.client) };
		if (file.endsWith(".yaml")) return { text, next: withoutYaml(text, path, set, key) };
		if (!set && key) return { text, next: withoutCommented(text, key, path) };
		const { settings } = await readJson(path);
		const hookless = set?.client === "llxprt" ? withoutSwitch(withoutHooks(settings, set)) : set ? withoutHooks(settings, set) : settings, next = key ? withoutServer(hookless, key) : hookless;
		return { text, next: next === settings || Bun.deepEquals(next, settings) ? text : `${JSON.stringify(next, null, 2)}\n` };
	});
	return steps.filter((step) => !step.endsWith("is already right"));
}

/** Runs a tool's own commands. One that says there is no such server had nothing to remove. */
async function byCommands(commands: string[][], dryRun: boolean): Promise<string[]> {
	const program = commands[0][0];
	if (Bun.which(program) === null && program === "openclaw") throw new Error("the openclaw command was not found, and only it can take the plugin out of OpenClaw's settings. Nothing was changed");
	if (Bun.which(program) === null) return [`the ${program} command was not found, so its list of MCP servers was not changed`];
	if (dryRun) return [`would run: ${commands.at(-1)!.join(" ")}`];
	let removed = false;
	for (const command of commands) {
		const { code, error } = await run(command);
		if (code === 0) removed = removed || command.at(-1) === NAME;
		else if (!/\bno\b|\bnot\b|unknown/i.test(error) || /did not finish/.test(error)) throw new Error(`"${command.slice(0, 3).join(" ")}" failed: ${error}`);
	}
	return removed ? [`removed it with the ${program} command`] : [];
}

async function removeFile(file: string, dryRun: boolean): Promise<string[]> {
	if (!existsSync(file)) return [];
	if (!callsUs(file)) return [`${file} is not from ${NAME}, so it stays`];
	if (dryRun) return [`would delete ${file}`];
	await rm(file);
	return [`deleted ${file}`];
}

async function disconnect(name: string, dryRun: boolean, keepsHooks: boolean): Promise<string[]> {
	const { server, commands, files = [], other } = PARTS[name](), { hooks } = CLIENTS[name];
	const hookFile = hooks?.file(), steps: string[] = [];
	if (hooks && hookFile && !files.includes(hookFile)) steps.push(...await clean(hookFile, hooks, server?.[0] === hookFile ? server[1] : undefined, dryRun));
	if (server && server[0] !== hookFile) steps.push(...await clean(server[0], undefined, server[1], dryRun));
	if (other && existsSync(other[0])) steps.push(...(await editFile(other[0], dryRun, async (path) => { const text = await readText(path) ?? ""; return { text, next: other[1](text, path) }; })).filter((step) => !step.endsWith("is already right")));
	if (commands) steps.push(...await byCommands(commands, dryRun));
	for (const file of files) if (!keepsHooks || file !== hookFile) steps.push(...await removeFile(file, dryRun));
	// Python keeps a compiled copy beside each file.
	if (!dryRun && name === "gptme" && !existsSync(gptmePlugin())) for (const dir of [dirname(gptmePlugin()), gptmePluginDir()]) await rm(join(dir, "__pycache__"), { recursive: true, force: true });
	if (!dryRun) for (const dir of name === "goose" ? [dirname(gooseHooks()), goosePluginDir()] : name === "openclaw" ? [openclawPluginDir()] : name === "mastracode" ? [dirname(mastracodePlugin())] : name === "gptme" ? [dirname(gptmePlugin()), gptmePluginDir()] : name === "nanobot" ? [dirname(nanobotSkill()), dirname(dirname(nanobotSkill()))] : []) await rmdir(dir).catch(() => {}); // only when empty
	return steps;
}

/** Whether the MCP server of this tool is still registered. */
async function hasServer(name: string): Promise<boolean> {
	const [file, key] = PARTS[name]().server!;
	try { const servers = (Bun.JSONC.parse(await readText(file) ?? "{}") as Settings)[key]; return isObject(servers) && servers[NAME] !== undefined; } catch { return false; }
}

/** Disconnects the named tools. One that fails does not stop the others; `ok` is then false. */
export async function uninstall(names: string[], dryRun: boolean): Promise<{ data: { ok: boolean; [key: string]: unknown }; text: string }> {
	const off = new Set(disconnected()), results = [];
	for (const name of new Set(names)) {
		const { label } = CLIENTS[name], other = SHARED[name];
		if (!dryRun) console.error(`Disconnecting ${label} ...`);
		try {
			const keepsHooks = other !== undefined && !names.includes(other) && !off.has(other) && await hasServer(other);
			const steps = await disconnect(name, dryRun, keepsHooks);
			if (steps.length === 0) steps.push("nothing of extra-memory was found in its settings");
			if (keepsHooks) steps.push(`its hooks and sessions are those of ${CLIENTS[other].label} too, so these stay. To stop both: ${NAME} uninstall ${name} ${other}`);
			else for (const tool of other ? [name, other] : [name]) off.add(tool);
			results.push({ client: name, ok: true, steps });
			if (!dryRun) await setDisconnected([...off]);
		} catch (error) { results.push({ client: name, ok: false, steps: [(error as Error).message] }); }
	}
	const lines = results.flatMap((r) => [`${CLIENTS[r.client].label}${r.ok ? "" : ": failed"}`, ...r.steps.map((s) => `  ${s}`)]);
	if (!dryRun && results.some((r) => r.ok)) lines.push(`Restart the tool. What is already stored stays. To connect it again: ${NAME} install ${results.filter((r) => r.ok).map((r) => r.client).join(" ")}`);
	return { data: { ok: results.every((r) => r.ok), dry_run: dryRun, clients: results }, text: lines.join("\n") };
}
