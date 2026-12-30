#!/usr/bin/env bun
/**
 * extra-memory command line. Follows https://clig.dev: results on stdout, messages on stderr, --json for scripts,
 * exit 0 = ok, 1 = failed, 2 = wrong usage. Plain text only (no color, no animation), so it reads well in a screen
 * reader and in a pipe.
 */
import { parseArgs } from "node:util";
import { version } from "../package.json";
import { api, dayStart, loadConfig, MACHINE, projectAt, STATE_DIR, type ClientConfig } from "../client/common";
import { checkBackups } from "./backups";
import { checkWaiting } from "./waiting";
import { checkCopies, copies } from "./copies";
import { completion } from "./completion";
import { demo } from "./demo";
import { fileHistory } from "./history";
import { FileError, exportName, exportTo, importFrom } from "./files";
import { CLIENTS, install, missingHooks } from "./install";
import { resume, resumeCommand } from "./resume";
import { transcript } from "./transcript";
import { InputError, OldMemoryError, UsageError } from "./usage";
import { changeList, ListError, type List } from "./lists";
import { note } from "./note";
import { printResult, warn } from "./print";
import { pin } from "./pin";
import { privacy } from "./private";
import { projects } from "./projects";
import { recallCommand } from "./recall";
import { remove } from "./remove";
import { recap } from "./recap";
import { removeSetup, serve, setup, whyStopped } from "./service";
import { isUnfinished, update } from "./update";

const DOCS = "https://github.com/delfrinandopranata/extra-memory/blob/main/docs/reference/cli.md";
const TIMEOUT_MS = 10_000;

const OPTIONS = {
	help: { type: "boolean", short: "h" },
	version: { type: "boolean" },
	json: { type: "boolean" },
	project: { type: "string", short: "p" },
	limit: { type: "string", short: "n" },
	kind: { type: "string" },
	list: { type: "string" },
	all: { type: "boolean", short: "a" },
	machine: { type: "string" },
	client: { type: "string" },
	since: { type: "string" },
	until: { type: "string" },
	relevance: { type: "boolean" },
	changed: { type: "boolean" },
	markdown: { type: "boolean" },
	offset: { type: "string" },
	"dry-run": { type: "boolean" },
	force: { type: "boolean", short: "f" },
	remove: { type: "boolean" },
	pin: { type: "boolean" },
	on: { type: "boolean" },
	off: { type: "boolean" },
	"password-file": { type: "string" },
} as const;
type Flag = keyof typeof OPTIONS;
type Values = { [K in Flag]?: (typeof OPTIONS)[K]["type"] extends "boolean" ? boolean : string };

interface Command {
	summary: string;
	usage: string;
	examples: string[];
	flags: Partial<Record<Flag, string>>;
	/** How many positional arguments: [min, max]. */
	args: [number, number];
	/** Works without client.json; run then gets no usable config. */
	local?: boolean;
	run: (config: ClientConfig, args: string[], values: Values) => Promise<{ data: unknown; text: string }>;
}

interface Event { /** Missing in `session` of an API before 2.20.0. */ uuid?: string; ts: string; kind: string; tool: string | null; text: string }
interface Hit extends Event { session_id: string; project: string; machine: string; client?: string | null }
interface Session { session_id: string; project: string; machine: string; client?: string | null; cwd?: string | null; first_ts: string; last_ts: string; events: number; first_prompt: string | null }
interface Stats {
	since: string; totals: { events: number; sessions: number; prompts: number };
	projects: { project: string; sessions: number; events: number }[];
	machines: { machine: string; sessions: number; events: number }[];
	/** Missing from an API before 2.6.0. */
	clients?: { client: string; sessions: number; events: number }[]; tools: { tool: string; calls: number }[];
}

const PROJECT_HELP = "Project name (default: the project of the current folder)";
const SINCE_HELP = "From this time: today, yesterday, 12h, 7d or 2w ago, or a UTC date such as 2026-12-01";
const RANGE_FLAGS = { machine: "Only this machine", client: "Only this AI tool, such as claude-code or codex", since: SINCE_HELP, until: "Before this time, written like --since" };
/** The project named, or else the current folder, whose project the API knows. */
const projectIn = (values: Values): { project: string; cwd?: string } => (values.project === undefined ? projectAt(process.cwd()) : { project: values.project });
/** Every project ("*") is the API's default, so it is left out. */
const projectFilter = (values: Values) => (values.project === "*" ? {} : projectIn(values));
const queryOf = (args: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(args)
	.filter(([, v]) => v !== undefined).map(([k, v]): [string, string] => [k, String(v)]));
const time = (ts: string) => ts.slice(0, 16).replace("T", " ");
const oneLine = (s: string | null, n: number) => {
	const line = (s ?? "").replace(/\s+/g, " ").trim();
	return line.length > n ? `${line.slice(0, n)}…` : line;
};
/** The machine, and the AI tool when it is known. */
const where = (s: { machine: string; client?: string | null }) => (s.client ? `${s.machine} (${s.client})` : s.machine);
const what = (e: Event) => (e.tool ? `${e.kind}:${e.tool}` : e.kind);

function kindOf(values: Values): string | undefined {
	if (values.kind !== undefined && !["prompt", "reply", "tool"].includes(values.kind)) throw new UsageError(`--kind must be prompt, reply or tool, not "${values.kind}"`);
	return values.kind;
}

function limitOf(values: Values, fallback: number, max: number): number {
	if (values.limit === undefined) return fallback;
	const n = Number(values.limit);
	if (!Number.isInteger(n) || n < 1 || n > max) throw new UsageError(`--limit must be a whole number from 1 to ${max}, not "${values.limit}"`);
	return n;
}

function renderLists(lists: List[]): string[] {
	return lists.flatMap((l) => {
		const state = Object.entries(l.state).map(([k, v]) => `${k}=${oneLine(String(v), 80)}`).join(", ");
		return [`${l.list}${state ? ` (${state})` : ""}`, ...l.items.map((i) => `  [${i.status ?? "todo"}] ${oneLine(String(i.task), 160)}`)];
	});
}

/** An empty variable counts as not set. */
const passwordFile = (values: Values) => values["password-file"] ?? (process.env.XM_BACKUP_PASSWORD_FILE || undefined);

async function newestSession(config: ClientConfig, values: Values): Promise<string> {
	const { sessions } = await api<{ sessions: Session[] }>(config, `/x/sessions?${queryOf({ ...projectFilter(values), limit: 1 })}`, { timeoutMs: TIMEOUT_MS });
	if (sessions.length === 0) throw new InputError("This project has no session yet.\nFind names with: extra-memory projects");
	return sessions[0].session_id;
}

export const COMMANDS: Record<string, Command> = {
	search: {
		summary: "Search past prompts, replies and tool calls, newest first",
		usage: "search <words...>",
		examples: ["search tunnel timeout", "search '\"exact phrase\" OR other' --project '*'", "search deploy --kind prompt --client codex", "search -- tunnel -docker   (leaves out docker)"],
		flags: { project: `${PROJECT_HELP}; '*' searches every project`, kind: "Only prompt, reply or tool", ...RANGE_FLAGS, relevance: "Best match first, not newest first", limit: "How many results, 1 to 50 (default 20)" },
		args: [1, Infinity],
		async run(config, args, values) {
			const limit = limitOf(values, 20, 50);
			const data = await api<{ project?: string | null; results: Hit[] }>(config, "/x/search", { timeoutMs: TIMEOUT_MS,
				body: { query: args.join(" "), ...projectFilter(values), kind: kindOf(values), limit,
					machine: values.machine, client: values.client, since: values.since, until: values.until, sort: values.relevance ? "relevance" : undefined } });
			const text = data.results.length === 0
				? `No matches in ${values.project === "*" ? "any project" : `project ${data.project ?? projectIn(values).project}. Search every project with --project '*'`}.`
				: data.results.map((h) => `${time(h.ts)}  ${where(h)}  ${h.project}  ${what(h)}\n  ${oneLine(h.text, 200)}\n  session ${h.session_id}${h.uuid ? `\n  event ${h.uuid}` : ""}`).join("\n");
			return { data, text };
		},
	},
	show: {
		summary: "Show one found event in full, with what came before and after it",
		usage: "show <event>",
		examples: ["show 7d3f0c52-6c0b-4a57-9f0e-2f4f3c1f7a10:0", "show <event> --limit 1   (only the event)"],
		flags: { limit: "How many events, 1 to 1000 (default 9)" },
		args: [1, 1],
		async run(config, [event], values) {
			const data = await api<{ session: Session; events: Event[] }>(config, `/x/session?${queryOf({ around: event, limit: limitOf(values, 9, 1000) })}`, { timeoutMs: TIMEOUT_MS });
			const s = data.session;
			return { data, text: [`Session ${s.session_id}, project ${s.project}, on ${where(s)}`,
				...data.events.map((e) => (e.uuid === event ? `\n${time(e.ts)}  ${what(e)}  event ${e.uuid}\n${e.text}\n` : `${time(e.ts)}  ${what(e)}  ${oneLine(e.text, 300)}`))].join("\n") };
		},
	},
	session: {
		summary: "Show one past session in order, or the newest of a project",
		usage: "session [id]",
		examples: ["session", "session 0b9c2f6e   (the start of an id is enough)", "session <id> --kind prompt", "session <id> --markdown > session.md"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)", markdown: "Print the whole session as Markdown, with every text in full", kind: "Only prompt, reply or tool", limit: "How many events, 1 to 1000 (default 200)", offset: "Skip this many events (default 0)" },
		args: [0, 1],
		async run(config, [given], values) {
			const kind = kindOf(values);
			if (given !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			const id = given ?? await newestSession(config, values);
			if (values.markdown) {
				if (values.limit !== undefined || values.offset !== undefined) throw new UsageError("--markdown prints the whole session, so --limit and --offset do not apply");
				return transcript(config, id, kind);
			}
			const limit = limitOf(values, 200, 1000);
			const offset = Number(values.offset ?? 0);
			if (!Number.isInteger(offset) || offset < 0) throw new UsageError(`--offset must be a whole number, 0 or more, not "${values.offset}"`);
			const data = await api<{ session: Session; total: number; next_offset: number | null; events: Event[] }>(config, `/x/session?${queryOf({ id, limit, offset, kind })}`, { timeoutMs: TIMEOUT_MS });
			const s = data.session;
			const lines = [`Session ${s.session_id}, project ${s.project}, on ${where(s)}, ${time(s.first_ts)} to ${time(s.last_ts)} UTC`,
				...data.events.map((e) => `${time(e.ts)}  ${what(e)}  ${oneLine(e.text, 300)}`)];
			if (data.next_offset != null) lines.push(`Events ${offset + 1} to ${data.next_offset} of ${data.total}. Read on with --offset ${data.next_offset}`);
			const command = resumeCommand(s);
			if (command) lines.push(`Go on with this session${s.machine === MACHINE ? "" : ` on ${s.machine}`}: ${command}`);
			return { data: { ...data, resume: command }, text: lines.join("\n") };
		},
	},
	resume: {
		summary: "Go on with the newest session of this folder, in its own AI tool",
		usage: "resume [id]",
		examples: ["resume", "resume 0b9c2f6e", "resume --client codex", "resume --dry-run"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)", client: "Without an id: only this AI tool, such as claude-code or codex",
			"dry-run": "Print the command, and start nothing" },
		args: [0, 1],
		run(config, [id], values) {
			if (id !== undefined && (values.project !== undefined || values.client !== undefined)) throw new UsageError("give a session id, or --project and --client, not both");
			return resume(config, id, { ...projectFilter(values), client: values.client }, values["dry-run"] === true);
		},
	},
	sessions: {
		summary: "List past sessions in a time range, newest first",
		usage: "sessions",
		examples: ["sessions --since yesterday --until today", "sessions --project '*' --since 2026-12-01 --until 2026-12-08"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, ...RANGE_FLAGS, limit: "How many sessions, 1 to 100 (default 20)" },
		args: [0, 0],
		async run(config, _args, values) {
			const query = queryOf({ ...projectFilter(values), machine: values.machine, client: values.client, since: values.since, until: values.until, limit: limitOf(values, 20, 100) });
			const data = await api<{ sessions: Session[] }>(config, `/x/sessions?${query}`, { timeoutMs: TIMEOUT_MS });
			return { data, text: data.sessions.length === 0 ? "No sessions match."
				: data.sessions.map((s) => `${time(s.last_ts)}  ${where(s)}  ${s.project}  ${oneLine(s.first_prompt, 160)}\n  session ${s.session_id}`).join("\n") };
		},
	},
	file: {
		summary: "Show which past sessions changed or read a file",
		usage: "file <path>",
		examples: ["file src/main.ts", "file src/main.ts --changed", "file Dockerfile --project '*' --since 30d"],
		flags: { project: `${PROJECT_HELP}; '*' looks in every project`, changed: "Only sessions that changed the file", ...RANGE_FLAGS, limit: "How many sessions, 1 to 100 (default 20)" },
		args: [1, 1],
		run: (config, [path], values) => fileHistory(config, path, { ...projectFilter(values), changed: values.changed ? "true" : undefined,
			machine: values.machine, client: values.client, since: values.since, until: values.until, limit: String(limitOf(values, 20, 100)) }),
	},
	recap: {
		summary: "Show what was done on each day, as Markdown",
		usage: "recap",
		examples: ["recap", "recap --since today", "recap --project shop --since 2026-12-01 --until 2027-01-01 > december.md"],
		flags: { project: "Only this project (default: every project)", ...RANGE_FLAGS, since: `${SINCE_HELP} (default: today and the 6 days before)` },
		args: [0, 0],
		run: (config, _args, values) => recap(config, { project: values.project === "*" ? undefined : values.project, machine: values.machine,
			client: values.client, since: values.since, until: values.until }),
	},
	stats: {
		summary: "Count stored sessions and events",
		usage: "stats",
		examples: ["stats", "stats --project shop --since 30d"],
		flags: { project: "Only this project (default: every project)", since: `${SINCE_HELP} (default 7d)` },
		args: [0, 0],
		async run(config, _args, values) {
			const project = values.project === "*" ? undefined : values.project;
			const data = await api<Stats>(config, `/x/stats?${queryOf({ project, since: values.since })}`, { timeoutMs: TIMEOUT_MS });
			const rows = (title: string, list: string[]) => (list.length > 0 ? ["", title, ...list.map((l) => `  ${l}`)] : []);
			return { data, text: [`Since ${time(data.since)} UTC: ${data.totals.sessions} sessions, ${data.totals.prompts} prompts, ${data.totals.events} events`,
				...rows("Projects", data.projects.map((p) => `${p.project}: ${p.sessions} sessions, ${p.events} events`)),
				...rows("Machines", data.machines.map((m) => `${m.machine}: ${m.sessions} sessions, ${m.events} events`)),
				...rows("AI tools", (data.clients ?? []).map((c) => `${c.client}: ${c.sessions} sessions, ${c.events} events`)),
				...rows("Most used tools", data.tools.map((t) => `${t.tool}: ${t.calls}`))].join("\n") };
		},
	},
	projects: {
		summary: "List and rename projects, and say which folders hold them",
		usage: "projects [add|remove <folder> | rename <name> <new name>]",
		examples: ["projects", "projects add ~/work/clients", "projects remove ~/work/clients", "projects rename old-shop shop"],
		flags: { "dry-run": "With rename: say what would change, and change nothing", force: "With rename: do not ask when the new name has work already" },
		args: [0, 3],
		run: (config, args, values) => projects(config, args, { dryRun: values["dry-run"] === true, force: values.force === true }),
	},
	private: {
		summary: "List private folders, whose work is never stored, and change them",
		usage: "private [add|remove <folder>]",
		examples: ["private", "private add ~/work/secret", "private remove ~/work/secret"],
		flags: {},
		args: [0, 2],
		run: (config, args) => privacy(config, args),
	},
	delete: {
		summary: "Delete a session, a to-do list or a whole project for good",
		usage: "delete [id]",
		examples: ["delete 0b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11", "delete --list release", "delete --project old-shop --dry-run", "delete --project old-shop"],
		flags: { project: "Delete everything of this project. With --list, only that list of it", list: "Delete this list, of the project of the current folder or of --project",
			"dry-run": "Say what would be deleted, and delete nothing", force: "Do not ask first" },
		args: [0, 1],
		run: (config, [id], values) => remove(config, { id, project: values.project, list: values.list, dryRun: values["dry-run"] === true, force: values.force === true }),
	},
	context: {
		summary: "Show a project's recent sessions and open lists",
		usage: "context",
		examples: ["context", "context --project shop --limit 3"],
		flags: { project: PROJECT_HELP, limit: "How many sessions, 1 to 30 (default 8)" },
		args: [0, 0],
		async run(config, _args, values) {
			const limit = limitOf(values, 8, 30);
			const data = await api<{ project: string; /** Missing from an API before 2.36.0. */ pinned?: Session[]; sessions: Session[]; work_state: List[] }>(config, `/x/context?${queryOf({ ...projectIn(values), limit })}`, { timeoutMs: TIMEOUT_MS });
			const { project } = data;
			if (data.sessions.length === 0 && data.work_state.length === 0) return { data, text: `Nothing stored for project ${project} yet.` };
			const pinned = (data.pinned ?? []).map((s) => `${time(s.last_ts)}  ${where(s)}  ${oneLine(s.first_prompt, 160)}\n  session ${s.session_id}`);
			const lines = [...(pinned.length > 0 ? ["Pinned", ...pinned, ""] : []), `Recent sessions in ${project} (UTC)`,
				...data.sessions.map((s) => `${time(s.last_ts)}  ${where(s)}  ${oneLine(s.first_prompt, 160)}\n  session ${s.session_id}`)];
			if (data.work_state.length > 0) lines.push("", "Open lists", ...renderLists(data.work_state));
			return { data, text: lines.join("\n") };
		},
	},
	lists: {
		summary: "Show to-do lists, and change their items",
		usage: "lists [add|start|done|drop <list> <task>]",
		examples: ["lists", "lists --list release --all", "lists add release Test on a Mac", "lists done release mac   (words that only one item contains)"],
		flags: { project: PROJECT_HELP, list: "Only this list", all: "Include finished lists and items" },
		args: [0, Infinity],
		async run(config, args, values) {
			if (args.length > 0) {
				if (values.list !== undefined || values.all) throw new UsageError("--list and --all only choose what is shown. Name the list after the action: lists done <list> <task>");
				const { data, change } = await changeList(config, projectIn(values), args);
				return { data, text: [change, ...(data.lists.length === 0 ? [`Nothing is open in this list of project ${data.project} any more.`] : renderLists(data.lists))].join("\n") };
			}
			const query = new URLSearchParams(projectIn(values));
			if (values.list) query.set("list", values.list);
			if (values.all) query.set("include_closed", "true");
			const data = await api<{ project: string; lists: List[] }>(config, `/x/work-state?${query}`, { timeoutMs: TIMEOUT_MS });
			return { data, text: data.lists.length === 0 ? `No ${values.all ? "" : "open "}lists in project ${data.project}.` : renderLists(data.lists).join("\n") };
		},
	},
	recall: {
		summary: "Show what a prompt brings up from memory, or turn that off",
		usage: "recall [prompt...]",
		examples: ["recall why does the tunnel time out", "recall", "recall --off"],
		flags: { project: `${PROJECT_HELP}; '*' looks in every project`, off: "Prompts bring up nothing on this machine, in any AI tool", on: "Prompts bring up matching past sessions again (default)" },
		args: [0, Infinity],
		run(config, args, values) {
			if (args.length === 0 && values.project !== undefined) throw new UsageError("--project needs a prompt");
			return recallCommand(config, args, projectFilter(values), { on: values.on, off: values.off });
		},
	},
	note: {
		summary: "Store a note of your own, which later sessions and searches find",
		usage: "note <text...>",
		examples: ["note Port 8082 is taken by the old proxy", "note --project shop Deploy only after 18:00", "note --pin Never deploy on a Friday", "note - < decision.md"],
		flags: { project: PROJECT_HELP, pin: "Also pin it, so that every new session of the project sees it" },
		args: [1, Infinity],
		run: (config, args, values) => note(config, args, values.project, values.pin === true),
	},
	pin: {
		summary: "Show a session or note to every new session of its project",
		usage: "pin [id]",
		examples: ["pin", "pin 0b9c2f6e", "pin 0b9c2f6e --remove"],
		flags: { project: `Without an id: ${PROJECT_HELP[0].toLowerCase()}${PROJECT_HELP.slice(1)}; '*' lists the pins of every project`, remove: "Take the pin off. The session stays stored" },
		args: [0, 1],
		run: (config, [id], values) => {
			if (id !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			if (id === undefined && values.remove) throw new UsageError("say which pin to take off: pin <id> --remove. See the ids with: extra-memory pin");
			return pin(config, id, values.remove === true, projectFilter(values));
		},
	},
	redact: {
		summary: "Remove known secrets from text that is already stored",
		usage: "redact",
		examples: ["redact --dry-run", "redact"],
		flags: { "dry-run": "Count what would change, and change nothing", force: "Do not ask first" },
		args: [0, 0],
		async run(config, _args, values) {
			const pass = async (dry_run: boolean) => {
				const sum = { scanned: 0, events: 0, list_entries: 0 };
				for (let after: string | null | undefined; after !== null;) {
					const batch: typeof sum & { next: string | null } = await api(config, "/x/redact", { body: { after, dry_run }, timeoutMs: 60_000 });
					for (const key of ["scanned", "events", "list_entries"] as const) sum[key] += batch[key];
					after = batch.next;
				}
				return sum;
			};
			const counts = (n: { events: number; list_entries: number }) => `${n.events} events and ${n.list_entries} list entries`;
			if (!values["dry-run"] && !values.force && !process.stdin.isTTY) {
				throw new UsageError("redact asks before it changes anything, and there is no terminal to ask in. Add --force to skip the question");
			}
			if (values["dry-run"] || !values.force) {
				const found = await pass(true);
				const text = `Secrets found in ${counts(found)}, of ${found.scanned} events.`;
				if (values["dry-run"] || found.events + found.list_entries === 0) return { data: { ...found, dry_run: true }, text };
				warn(text);
				if (!confirm("Remove them for good? This cannot be undone.")) return { data: { ...found, dry_run: true }, text: "Nothing was changed." };
			}
			const done = await pass(false);
			return { data: { ...done, dry_run: false }, text: `Removed secrets from ${counts(done)}. Transcripts and existing backups still hold them, so change those passwords and tokens.` };
		},
	},
	demo: {
		summary: "Try saving, finding and removing with made-up text, without setup",
		usage: "demo",
		examples: ["demo", "demo --json"],
		flags: {},
		args: [0, 0],
		local: true,
		run: () => demo(),
	},
	setup: {
		summary: "Start a memory on this machine, without Docker, and connect its AI tools",
		usage: "setup",
		examples: ["setup --dry-run", "setup", "setup --remove"],
		flags: { "dry-run": "Say what would change, and change nothing", remove: "Stop the memory and do not start it at login. Keeps the data" },
		args: [0, 0],
		local: true,
		run: (_config, _args, values) => (values.remove ? removeSetup : setup)(values["dry-run"] === true),
	},
	serve: {
		summary: "Run the memory in this terminal, instead of in the background",
		usage: "serve",
		examples: ["serve"],
		flags: {},
		args: [0, 0],
		local: true,
		run: async () => { await serve(); return { data: { ok: true }, text: "Stopped." }; },
	},
	export: {
		summary: "Save the whole memory to one file",
		usage: "export [file]",
		examples: ["export", "export ~/memory.jsonl.gz", "export --password-file ~/memory-password"],
		flags: { force: "Replace the file if it exists", "password-file": "Encrypt with the password in this file" },
		args: [0, 1],
		run: (config, [file], values) => exportTo(config, file ?? `${exportName()}${passwordFile(values) ? ".enc" : ""}`, values.force === true, passwordFile(values)),
	},
	import: {
		summary: "Add an exported file, or your chats of ChatGPT and Claude, to the memory",
		usage: "import <file>",
		examples: ["import extra-memory-20261228T100000Z.jsonl.gz", "import --dry-run memory.jsonl", "import ~/Downloads/chatgpt-export.zip", "import ~/Downloads/claude-export.zip --project ideas"],
		flags: { project: "Store the chats of ChatGPT or Claude under this project (default: chatgpt or claude-ai)", "dry-run": "Check the file, and import nothing", "password-file": "The password of an encrypted file is in this file" },
		args: [1, 1],
		run: (config, [file], values) => importFrom(config, file, passwordFile(values), values["dry-run"] === true, values.project),
	},
	copies: {
		summary: "Keep a daily copy of the whole memory on this machine too",
		usage: "copies [on|off]",
		examples: ["copies on", "copies on --password-file ~/.extra-memory/backup-password", "copies", "copies off"],
		flags: { "password-file": "With on: encrypt the copies with the password in this file" },
		args: [0, 1],
		run: (config, [action], values) => copies(config, action, values["password-file"]),
	},
	restore: {
		summary: "Replace a damaged database with the newest backup",
		usage: "restore [file]",
		examples: ["restore --dry-run", "restore"],
		flags: { "dry-run": "Say what would change, and change nothing", force: "Also replace a database that still opens", "password-file": "The password of an encrypted file is in this file" },
		args: [0, 1],
		local: true,
		run: async (_config, [file], values) => (await import("./restore")).restore(file, { force: values.force === true, dryRun: values["dry-run"] === true, passwordFile: passwordFile(values) }),
	},
	install: {
		summary: "Connect the AI tools on this machine to the memory",
		usage: "install [tool...]",
		examples: ["install --dry-run", "install", "install codex gemini"],
		flags: { "dry-run": "Say what would change, and change nothing" },
		args: [0, Infinity],
		local: true,
		run(_config, args, values) {
			const unknown = args.find((name) => !Object.hasOwn(CLIENTS, name));
			if (unknown !== undefined) throw new UsageError(`unknown tool "${unknown}". Known: ${Object.keys(CLIENTS).join(", ")}`);
			return install(args, values["dry-run"] === true);
		},
	},
	update: {
		summary: "Get the newest version, and restart the memory if it runs here",
		usage: "update",
		examples: ["update --dry-run", "update"],
		flags: { "dry-run": "Say what would change, and change nothing", force: "Repeat the steps after an update, also when nothing is new" },
		args: [0, 0],
		local: true,
		run: (_config, _args, values) => update(values["dry-run"] === true, values.force === true),
	},
	completion: {
		summary: "Print a script that completes commands and flags with Tab",
		usage: "completion <bash|zsh|fish>",
		examples: ["completion zsh", "completion fish > ~/.config/fish/completions/extra-memory.fish"],
		flags: {},
		args: [1, 1],
		local: true,
		run: async (_config, [shell]) => { const script = completion(shell, completable()); return { data: { shell, script }, text: script }; },
	},
	doctor: {
		summary: "Check that this machine can reach its memory",
		usage: "doctor",
		examples: ["doctor", "doctor --json"],
		flags: {},
		args: [0, 0],
		async run(config) {
			await api(config, "/health", { timeoutMs: TIMEOUT_MS });
			await api(config, "/x/context?project=doctor&limit=1", { timeoutMs: TIMEOUT_MS }); // needs the token and the database
			const { found, problems } = await missingHooks();
			if (found.length === 0) problems.push("No supported AI tool was found on this machine.");
			let last: string | null = null;
			try {
				last = (await api<{ sessions: Session[] }>(config, `/x/sessions?${queryOf({ machine: MACHINE, limit: 1 })}`, { timeoutMs: TIMEOUT_MS })).sessions[0]?.last_ts ?? null;
				if (last === null) problems.push(`No session from this machine (${MACHINE}) is stored yet. Store past ones with: bun client/ingest.ts --all`);
			} catch (error) {
				if (!/ 404: /.test(String(error))) throw error;
				problems.push("The memory API is older than this command. On the host, run: extra-memory update");
			}
			const lines = [`OK: memory API at ${config.url} answers and accepts this machine's token.`];
			if (found.length > 0) lines.push(`AI tools found here: ${found.map((name) => CLIENTS[name].label).join(", ")}.`);
			if (last) lines.push(`OK: the newest session stored from this machine (${MACHINE}) is from ${time(last)} UTC.`);
			if (await isUnfinished()) problems.push("The last update did not finish, so the memory may still run the old version. Finish it with: extra-memory update");
			const waiting = await checkWaiting();
			problems.push(...waiting.problems);
			const backups = await checkBackups();
			if (backups?.ok) lines.push(`OK: ${backups.ok}`);
			// A memory without sessions has nothing to back up yet.
			if (backups?.problem && last) problems.push(backups.problem);
			const copy = await checkCopies();
			if (copy?.ok) lines.push(`OK: ${copy.ok}`);
			if (copy?.problem && last) problems.push(copy.problem);
			return { data: { ok: true, url: config.url, clients: found, last_session: last, waiting_turns: waiting.turns, last_backup: backups?.newest ? new Date(backups.newest.time).toISOString() : null, problems }, text: [...lines, ...problems.map((p) => `Problem: ${p}`)].join("\n") };
		},
	},
};

/** What a shell can complete as the first word after a command. */
const WORDS: Record<string, string[]> = { projects: ["add", "remove", "rename"], private: ["add", "remove"], copies: ["on", "off"], lists: ["add", "start", "done", "drop"], completion: ["bash", "zsh", "fish"], install: Object.keys(CLIENTS) };

const completable = () => Object.entries(COMMANDS).map(([name, c]) => ({ name, summary: c.summary, words: WORDS[name] ?? [],
	flags: [...Object.entries(c.flags), ["json", "Print JSON"], ["help", "Show help"]].map(([flag, help]) => {
		const option = OPTIONS[flag as Flag];
		return { name: flag!, help: help!, ...("short" in option ? { short: option.short } : {}) };
	}) }));

const flagLine = (name: Flag, help: string) => {
	const option = OPTIONS[name];
	const left = `${"short" in option ? `-${option.short}, ` : "    "}--${name}${option.type === "string" ? " <value>" : ""}`;
	return `  ${left.padEnd(24)}  ${help}`;
};
const COMMON_FLAGS = [flagLine("json", "Print JSON"), flagLine("help", "Show this help")];

export function help(name?: string): string {
	const command = name === undefined ? undefined : COMMANDS[name];
	if (!command) {
		return ["Search and read the shared memory of your AI sessions.", "",
			"Usage: extra-memory <command> [flags]", "",
			"Examples:", "  extra-memory search tunnel timeout", "  extra-memory context", "",
			"Commands:", ...Object.entries(COMMANDS).map(([n, c]) => `  ${n.padEnd(12)}${c.summary}`), "",
			"Flags:", ...COMMON_FLAGS, flagLine("version", "Show the version"), "",
			"Run 'extra-memory help <command>' for one command.", `Docs: ${DOCS}`].join("\n");
	}
	return [`${command.summary}.`, "", `Usage: extra-memory ${command.usage} [flags]`, "",
		"Examples:", ...command.examples.map((e) => `  extra-memory ${e}`), "",
		"Flags:", ...Object.entries(command.flags).map(([n, h]) => flagLine(n as Flag, h!)), ...COMMON_FLAGS, "", `Docs: ${DOCS}#${name}`].join("\n");
}

/** Closest command for a typo, or null when nothing is near. */
export function suggest(input: string): string | null {
	const distance = (a: string, b: string) => {
		let row = Array.from({ length: b.length + 1 }, (_, i) => i);
		for (let i = 1; i <= a.length; i++) {
			const next = [i];
			for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
			row = next;
		}
		return row[b.length];
	};
	const [best] = Object.keys(COMMANDS).map((name) => ({ name, d: distance(input, name) })).sort((a, b) => a.d - b.d);
	return best.d <= 2 ? best.name : null;
}

/** Turns an expected failure into what happened plus what to do next. */
function explain(error: unknown, config?: ClientConfig, stopped: string | null = null): string {
	const message = error instanceof Error ? error.message : String(error);
	if (!config) return `Cannot read the client config (${message}).\nCreate ${STATE_DIR}/client.json with "url" and "token", or set XM_URL and XM_TOKEN.`;
	if (/ 401: /.test(message)) return `The memory API refused the token.\nCheck that "token" in ${STATE_DIR}/client.json equals XM_TOKEN on the host.`;
	if (message.includes('404: {"error":"event not found"}')) return "No event has that id.\nFind ids with: extra-memory search <words>";
	if (message.includes('404: {"error":"list not found"}')) return "This project has no list with that name.\nFind names with: extra-memory lists --all";
	if (message.includes('404: {"error":"project not found"}')) return "Nothing is stored for a project with that name.\nFind names with: extra-memory projects";
	if (/^\/x\/session 404|\/x\/session\?.* 404: /.test(message)) return "No session has that id.\nFind ids with: extra-memory search <words>";
	if (error instanceof OldMemoryError || message.includes('404: {"error":"not found"}') || message.includes('400: {"error":"id is required"}')) return "The memory is older than this command. On the host, run: extra-memory update";
	const invalid = message.match(/ 400: \{"error":"(.*)"\}$/);
	if (error instanceof FileError || error instanceof ListError || error instanceof InputError) return message;
	if (invalid) return `The memory API did not accept that: ${invalid[1]}`;
	if (/^\/\S* \d{3}: /.test(message)) return `The memory API answered with an error: ${message}\nSee its log on the host: docs/how-to/fix-problems.md`;
	if (stopped) return `Cannot reach the memory API at ${config.url}. The memory on this machine does not run.\n${stopped}`;
	return `Cannot reach the memory API at ${config.url} (${message}).\nIs the memory running? See docs/how-to/fix-problems.md. On a box, check that the host is awake and its tunnel is up.`;
}

export async function main(argv: string[]): Promise<number> {
	let config: ClientConfig | undefined;
	try {
		let parsed;
		try {
			parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
		} catch (error) {
			throw new UsageError((error as Error).message);
		}
		const values = parsed.values as Values;
		for (const flag of ["since", "until"] as const) if (values[flag] !== undefined) values[flag] = dayStart(values[flag]);
		let [name, ...args] = parsed.positionals;
		if (values.version) { console.log(version); return 0; }
		if (name === "help") { values.help = true; [name, ...args] = args; }
		if (name === undefined) {
			if (values.help || argv.length === 0) { console.log(help()); return 0; }
			throw new UsageError("a command is required");
		}
		if (!Object.hasOwn(COMMANDS, name)) {
			const near = suggest(name);
			throw new UsageError(`unknown command "${name}"${near ? `. Did you mean "${near}"?` : ""}`);
		}
		if (values.help) { console.log(help(name)); return 0; }
		const command = COMMANDS[name];
		for (const flag of Object.keys(values)) {
			if (flag !== "json" && !(flag in command.flags)) throw new UsageError(`--${flag} does not apply to "${name}"`);
		}
		if (args.length < command.args[0] || args.length > command.args[1]) throw new UsageError(`usage: extra-memory ${command.usage}`);
		if (command.local) {
			try {
				const { data, text } = await command.run({ url: "", token: "" }, args, values);
				printResult(data, text, values.json);
				return (data as { ok?: boolean }).ok === false ? 1 : 0;
			} catch (error) {
				if (error instanceof UsageError) throw error;
				warn(error instanceof Error ? error.message : String(error));
				return 1;
			}
		}
		try { config = await loadConfig(); } catch (error) { warn(explain(error)); return 1; }
		const { data, text } = await command.run(config, args, values);
		printResult(data, text, values.json);
		return 0;
	} catch (error) {
		if (error instanceof UsageError) {
			warn(`${error.message}\nRun 'extra-memory --help' for usage.`);
			return 2;
		}
		warn(explain(error, config, await whyStopped()));
		return 1;
	}
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
