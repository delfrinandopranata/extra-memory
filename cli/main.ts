#!/usr/bin/env bun
/**
 * extra-memory command line. Follows https://clig.dev: results on stdout, messages on stderr, --json for scripts,
 * exit 0 = ok, 1 = failed, 2 = wrong usage. Plain text only (no color, no animation), so it reads well in a screen
 * reader and in a pipe.
 */
import { calendar } from "./calendar";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { version } from "../package.json";
import { api, dayStart, loadConfig, MACHINE, PERIOD_FORMS, periodAt, projectAt, STATE_DIR, type ClientConfig } from "../client/common";
import { brief } from "./brief";
import { sessionChanges } from "./changes";
import { copies } from "./copies";
import { browse } from "./browse";
import { completion, isKind, names } from "./completion";
import { demo } from "./demo";
import { doctor } from "./doctor";
import { changedLine } from "../client/hook";
import { compact } from "./compact";
import { aroundOf, withAround } from "./around";
import { budgetOf, comparedHours, GROUPINGS, hours, hoursBy, pauseOf, PERIODS, roundOf, withBudget } from "./hours";
import { idleOf, overview } from "./overview";
import { report } from "./report";
import { sessionScript } from "./script";
import { standup } from "./standup";
import { when } from "./when";
import { keep } from "./keep";
import { follow } from "./follow";
import { move } from "./move";
import { space } from "./space";
import { comparedTokens, amountOf, pricesAt, SAVED_PRICES, savePrices, tokenLine, tokens, withAmount } from "./tokens";
import { start } from "./start";
import { renameTag, tag, tagAll, tagNew, tags } from "./tag";
import { webPage } from "./page";
import { name } from "./name";
import { exportMarkdown } from "./folder";
import { machines } from "./machines";
import { lostFiles, recover, recoverInto } from "./recover";
import { changedFiles, checkTag, codeGiven, fileHistory, ranCommands, relatedSessions, repeatedPrompts, webLinks } from "./history";
import { FileError, exportName, exportProject, exportSessions, exportTo, importFrom } from "./files";
import { CLIENTS, install } from "./install";
import { rateFor, savedRates, saveRate } from "./rates";
import { pick, resume, resumeCommand, resumeIn } from "./resume";
import { csvOf, everyPage, type Page } from "./sessions";
import { transcript, withoutTags } from "./transcript";
import { undelete } from "./undelete";
import { InputError, OldMemoryError, UsageError } from "./usage";
import { changeList, checkboxes, dueDay, editItem, importList, moveItem, ListError, type List, finishedItems } from "./lists";
import { byDue, dueNote, dueOf } from "../client/due";
import { editNote, note, notes } from "./note";
import { printResult, warn } from "./print";
import { endOf, pin } from "./pin";
import { privacy } from "./private";
import { projects } from "./projects";
import { recallCommand } from "./recall";
import { remove } from "./remove";
import { redactStored } from "./redact";
import { recap } from "./recap";
import { newToken, removeSetup, serve, setup, whyStopped } from "./service";
import { update } from "./update";
import { why, whyCommit } from "./why";

const DOCS = "https://github.com/delfrinandopranata/extra-memory/blob/main/docs/reference/cli.md";
const TIMEOUT_MS = 10_000;

const OPTIONS = {
	help: { type: "boolean", short: "h" },
	version: { type: "boolean" },
	json: { type: "boolean" },
	project: { type: "string", short: "p" },
	limit: { type: "string", short: "n" },
	kind: { type: "string" },
	session: { type: "string" },
	list: { type: "string" },
	due: { type: "string" },
	to: { type: "string" },
	all: { type: "boolean", short: "a" },
	machine: { type: "string" },
	client: { type: "string" },
	in: { type: "string" },
	since: { type: "string" },
	until: { type: "string" },
	before: { type: "string" },
	relevance: { type: "boolean" },
	oldest: { type: "boolean" },
	per: { type: "string" },
	rate: { type: "string" },
	compare: { type: "boolean" },
	prices: { type: "string" },
	save: { type: "boolean" },
	tokens: { type: "boolean" },
	pause: { type: "string" },
	round: { type: "string" },
	during: { type: "string" },
	budget: { type: "string" },
	by: { type: "string" },
	idle: { type: "string" },
	open: { type: "boolean" },
	around: { type: "string" },
	finished: { type: "boolean" },
	every: { type: "string" },
	from: { type: "string" },
	new: { type: "boolean" },
	often: { type: "boolean" },
	pick: { type: "boolean" },
	script: { type: "boolean" },
	exact: { type: "boolean" },
	tool: { type: "string" },
	changed: { type: "boolean" },
	unfinished: { type: "boolean" },
	untagged: { type: "boolean" },
	diff: { type: "boolean" },
	csv: { type: "boolean" },
	commit: { type: "string" },
	raw: { type: "boolean" },
	tag: { type: "string" },
	language: { type: "string" },
	markdown: { type: "boolean" },
	calendar: { type: "boolean" },
	html: { type: "boolean" },
	offset: { type: "string" },
	"dry-run": { type: "boolean" },
	force: { type: "boolean", short: "f" },
	remove: { type: "boolean" },
	"new-token": { type: "boolean" },
	pin: { type: "boolean" },
	edit: { type: "string" },
	on: { type: "boolean" },
	off: { type: "boolean" },
	fix: { type: "boolean" },
	backups: { type: "boolean" },
	"no-open": { type: "boolean" },
	port: { type: "string" },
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
interface Session { tokens?: Parameters<typeof tokenLine>[0] | null; tags?: string[]; session_id: string; project: string; machine: string; client?: string | null; cwd?: string | null; first_ts: string; last_ts: string; events: number; first_prompt: string | null }
interface Stats {
	since: string; tag?: string; totals: { events: number; sessions: number; prompts: number };
	projects: { project: string; sessions: number; events: number }[];
	/** Missing from an API before 2.62.0. */
	database_bytes?: number;
	machines: { machine: string; sessions: number; events: number }[];
	/** Missing from an API before 2.6.0. */
	clients?: { client: string; sessions: number; events: number }[]; tools: { tool: string; calls: number }[];
	/** Missing from an API before 2.46.0. */
	days?: { day: string; sessions: number; prompts: number; events: number }[]; day_count?: number;
}

const PROJECT_HELP = "Project name (default: the project of the current folder)";
const SINCE_HELP = "From this time: today, yesterday, 12h, 7d or 2w ago, or a UTC date such as 2026-12-01";
const PIN_UNTIL = "End the pin by itself: after this day (today, tomorrow or 2027-01-31), or 12h, 3d or 2w from now";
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

function perOf(values: Values) {
	const per = PERIODS.find((p) => p === values.per);
	if (values.per !== undefined && per === undefined) throw new UsageError(`--per must be ${PERIODS.join(" or ")}, not "${values.per}"`);
	return per;
}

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
		return [`${l.project === undefined ? "" : `${l.project}: `}${l.list}${state ? ` (${state})` : ""}`, ...byDue(l.items).map((i) => `  [${i.status ?? "todo"}] ${oneLine(String(i.task), 160)}${dueNote(i)}`)];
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
		examples: ["search tunnel timeout", "search '\"exact phrase\" OR other' --project '*'", "search 'deploy*' --kind prompt --client codex", "search timeout --session 0b9c2f6e", "search --exact 'retry(3, {'", "search --oldest redis   (when it first came up)", "search --per session redis   (one result for each session)", "search --around 2 redis   (with what came before and after)", "search -- tunnel -docker   (leaves out docker)"],
		flags: { project: `${PROJECT_HELP}; '*' searches every project`, session: "Only this session. The start of its id is enough", kind: "Only prompt, reply or tool", tool: "Only calls of this tool, such as Bash or WebFetch", tag: "Only sessions with this tag", ...RANGE_FLAGS, exact: "Find the words as one text, with its punctuation and capitals", relevance: "Best match first, not newest first", oldest: "Oldest first, to see when something first came up", per: "session: one result for each session, with the number of its matches", around: "Also show this many events before and after each result, 1 to 10", limit: "How many results, 1 to 50 (default 20)" },
		args: [1, Infinity],
		async run(config, args, values) {
			const limit = limitOf(values, 20, 50), { session } = values, around = values.around === undefined ? 0 : aroundOf(values.around);
			if (session !== undefined && values.project !== undefined) throw new UsageError("give --session or --project, not both");
			if (values.exact && values.relevance) throw new UsageError("an exact search is sorted by time, so --relevance does not apply");
			if (values.oldest && values.relevance) throw new UsageError("give --oldest or --relevance, not both");
			if (values.per !== undefined && values.per !== "session") throw new UsageError(`--per must be session, not "${values.per}"`);
			const data = await api<{ project?: string | null; session?: string | null; per?: string; exact?: boolean; tool?: string; tag?: string; results: (Hit & { matches?: number })[]; try?: string; respelled?: Record<string, string> }>(config, "/x/search", { timeoutMs: TIMEOUT_MS,
				body: { query: args.join(" "), session, ...(session === undefined ? projectFilter(values) : {}), kind: kindOf(values), tool: values.tool, tag: values.tag, limit,
					machine: values.machine, client: values.client, since: values.since, until: values.until, sort: values.relevance ? "relevance" : values.oldest ? "oldest" : undefined, exact: values.exact, per: values.per } })
				.catch((error: Error) => { throw error.message.includes("sort must be recent or relevance") ? new OldMemoryError() : error; }); // before 2.114.0
			// A memory from before 2.40.0 passes over the session, and searches every project.
			if (session !== undefined && !data.session) throw new OldMemoryError();
			// One from before 2.60.0 looks for the words apart.
			if (values.exact && !data.exact) throw new OldMemoryError();
			// And one from before 2.62.0 finds more than the calls of one tool.
			if (values.tool?.trim() && !data.tool) throw new OldMemoryError();
			if (values.tag?.trim() && !data.tag) throw new OldMemoryError(); // before 2.104.0
			if (values.per && !data.per) throw new OldMemoryError(); // before 2.159.0
			const near = around === 0 ? undefined : await withAround(config, data.results, around, TIMEOUT_MS);
			const beside = (events: Event[] | undefined) => (events ?? []).map((e) => `  | ${what(e)}  ${oneLine(e.text, 200)}\n`).join("");
			const text = data.results.length === 0
				? session !== undefined ? `No matches in session ${data.session}.` : `No matches in ${values.project === "*" ? "any project" : `project ${data.project ?? projectIn(values).project}. Search every project with --project '*'`}.`
				: data.results.map((h, i) => `${time(h.ts)}  ${where(h)}  ${h.project}  ${what(h)}\n${beside(near?.[i].before)}  ${oneLine(h.text, 200)}\n${beside(near?.[i].after)}  session ${h.session_id}${h.matches === undefined ? "" : `, ${h.matches} match${h.matches === 1 ? "" : "es"}`}${h.uuid ? `\n  event ${h.uuid}` : ""}`).join("\n");
			const wider = data.try && data.respelled ? `\nDid you mean: ${data.try}` : data.try ? `\nThis wider search has matches: ${data.try}\nPut it in single quotes, with the same flags.` : "";
			return { data: near ? { ...data, results: near } : data, text: text + wider };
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
		examples: ["session", "session 0b9c2f6e   (the start of an id is enough)", "session <id> --kind prompt", "session <id> --markdown > session.md", "session <id> --html > session.html"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)", markdown: "Print the whole session as Markdown, with every text in full", html: "Print the whole session as one web page, to share or print", kind: "Only prompt, reply or tool", limit: "How many events, 1 to 1000 (default 200)", offset: "Skip this many events (default 0)" },
		args: [0, 1],
		async run(config, [given], values) {
			const kind = kindOf(values);
			if (given !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			const id = given ?? await newestSession(config, values);
			if (values.markdown || values.html) {
				if (values.markdown && values.html) throw new UsageError("give --markdown or --html, not both");
				if (values.limit !== undefined || values.offset !== undefined) throw new UsageError(`--${values.html ? "html" : "markdown"} prints the whole session, so --limit and --offset do not apply`);
				return transcript(config, id, kind, values.html ? webPage : undefined);
			}
			const limit = limitOf(values, 200, 1000);
			const offset = Number(values.offset ?? 0);
			if (!Number.isInteger(offset) || offset < 0) throw new UsageError(`--offset must be a whole number, 0 or more, not "${values.offset}"`);
			const data = await api<{ session: Session; total: number; next_offset: number | null; events: Event[] }>(config, `/x/session?${queryOf({ id, limit, offset, kind })}`, { timeoutMs: TIMEOUT_MS });
			const s = data.session;
			const { work, tags: here } = withoutTags(data.events), tags = s.tags?.map((t) => `#${t}`) ?? here; // before 2.183.0 the memory gave tags only as events
			const lines = [`Session ${s.session_id}, project ${s.project}, on ${where(s)}, ${time(s.first_ts)} to ${time(s.last_ts)} UTC${tags.length > 0 ? `, ${tags.join(" ")}` : ""}`,
				...work.map((e) => `${time(e.ts)}  ${what(e)}  ${oneLine(e.text, 300)}`)];
			if (data.next_offset != null) lines.push(`Events ${offset + 1} to ${data.next_offset} of ${data.total}. Read on with --offset ${data.next_offset}`);
			if (s.tokens) lines.push(`Tokens: ${tokenLine(s.tokens)}`);
			const command = resumeCommand(s);
			if (command) lines.push(`Go on with this session${s.machine === MACHINE ? "" : ` on ${s.machine}`}: ${command}`);
			return { data: { ...data, resume: command }, text: lines.join("\n") };
		},
	},
	changes: {
		summary: "Show what a session changed in the files, as a diff",
		usage: "changes [id] [words of the path]",
		examples: ["changes", "changes 0b9c2f6e   (the start of an id is enough)", "changes 0b9c2f6e main.ts"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)" },
		args: [0, Infinity],
		async run(config, [given, ...words], values) {
			if (given !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			return sessionChanges(config, given ?? await newestSession(config, values), words);
		},
	},
	why: {
		summary: "Show which session wrote a line of a file, or made a commit",
		usage: "why <file>:<line> | why <file> <text> | why --commit <commit>",
		examples: ["why src/main.ts:42", "why src/main.ts 'timeout: 30_000'   (the whole line, without the spaces around it)", "why --commit HEAD", "why src/main.ts:42 --project '*'"],
		flags: { commit: "Show the sessions that made this commit of the Git repository here", project: `${PROJECT_HELP}; '*' looks in every project` },
		args: [0, Infinity],
		run(config, [file, ...text], values) {
			if (values.commit !== undefined) {
				if (file !== undefined) throw new UsageError("give a file or --commit, not both");
				return whyCommit(config, values.commit, projectFilter(values));
			}
			if (file === undefined) throw new UsageError("say which line or commit: extra-memory why src/main.ts:42, or extra-memory why --commit HEAD");
			return why(config, file, text.join(" "), projectFilter(values));
		},
	},
	related: {
		summary: "Show the sessions that changed the same files as one",
		usage: "related [id]",
		examples: ["related", "related 0b9c2f6e   (the start of an id is enough)"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)", limit: "How many sessions, 1 to 50 (default 10)" },
		args: [0, 1],
		async run(config, [given], values) {
			if (given !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			const limit = limitOf(values, 10, 50);
			return relatedSessions(config, given ?? await newestSession(config, values), limit);
		},
	},
	resume: {
		summary: "Go on with the newest session of this folder, in its own AI tool or another",
		usage: "resume [id]",
		examples: ["resume", "resume 0b9c2f6e", "resume --pick", "resume --pick payment retries --project '*'", "resume --in codex", "resume --client codex", "resume --dry-run"],
		flags: { project: "Without an id: the newest session of this project, or of any with '*' (default: the project of the current folder)", client: "Without an id: only this AI tool, such as claude-code or codex",
			in: "Go on in this AI tool instead, which gets the last prompts and the last reply. Also for a session of another machine",
			"dry-run": "Print the command, and start nothing",
			pick: "Choose from a list of the 10 newest sessions, or of those with the words given in their name or first prompt" },
		args: [0, Infinity],
		async run(config, args, values) {
			let id: string | undefined = args[0];
			if (!values.pick && args.length > 1) throw new UsageError("give one session id, or --pick with words to choose from a list");
			if (!values.pick && id !== undefined && (values.project !== undefined || values.client !== undefined)) throw new UsageError("give a session id, or --project and --client, not both");
			const filter = { ...projectFilter(values), client: values.client }, dryRun = values["dry-run"] === true;
			if (values.pick) {
				const picked = await pick(config, args.join(" ").trim() || undefined, filter, values.in !== undefined);
				if (picked === null) return { data: { session_id: null }, text: "Nothing was started." };
				id = picked;
			}
			return values.in === undefined ? resume(config, id, filter, dryRun) : resumeIn(config, String(values.in), id, filter, dryRun);
		},
	},
	sessions: {
		summary: "List past sessions, newest first, by words or time",
		usage: "sessions [words]",
		examples: ["sessions payment retries", "sessions --unfinished", "sessions --untagged --project '*' --since 30d   (to give them a tag)", "sessions --since yesterday --until today", "sessions --tag acme --project '*' --csv > acme.csv", "sessions --project '*' --since 2026-12-01 --until 2026-12-08"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, tag: "Only sessions with this tag", untagged: "Only sessions without any tag", unfinished: "Only sessions that stopped before the AI gave its last reply", ...RANGE_FLAGS, csv: "Print all of them as a table for a spreadsheet", limit: "How many sessions, 1 to 100 (default 20). With --csv: up to 10000 (default: all)" },
		args: [0, Infinity],
		async run(config, args, values) {
			if (values.untagged && values.tag !== undefined) throw new UsageError("give --tag or --untagged, not both");
			const words = args.join(" ").trim() || undefined;
			if (values.csv && values.json) throw new UsageError("give --csv or --json, not both");
			const ask = (limit: number, offset?: number) => api<Page & { query?: string; unfinished?: boolean; untagged?: boolean; tag?: string }>(config, `/x/sessions?${queryOf({ query: words, tag: values.tag, untagged: values.untagged ? "true" : undefined, unfinished: values.unfinished ? "true" : undefined, ...projectFilter(values), machine: values.machine, client: values.client, since: values.since, until: values.until, limit, offset })}`, { timeoutMs: TIMEOUT_MS });
			// A table is for all of them, and a list on the screen for the newest.
			const data = values.csv ? await everyPage(ask, values.limit === undefined ? undefined : limitOf(values, 20, 10_000)) : await ask(limitOf(values, 20, 100));
			// An older memory passes over the words (before 2.86.0), --unfinished (before 2.92.0), --tag (before 2.102.0) and --untagged (before 2.156.0), and lists every session.
			if ((words !== undefined && data.query === undefined) || (values.unfinished && !data.unfinished) || (values.untagged && !data.untagged) || (values.tag?.trim() && !data.tag)) throw new OldMemoryError();
			if (values.csv) return { data, text: csvOf(data.sessions) };
			return { data, text: data.sessions.length === 0 ? "No sessions match."
				: data.sessions.map((s) => `${time(s.last_ts)}  ${where(s)}  ${s.project}  ${oneLine(s.first_prompt, 160)}\n  session ${s.session_id}${s.tags?.length ? `\n  tags ${s.tags.map((t) => `#${t}`).join(" ")}` : ""}`).join("\n") };
		},
	},
	file: {
		summary: "Show which past sessions changed or read a file",
		usage: "file <path>",
		examples: ["file src/main.ts", "file src/main.ts --changed", "file src/main.ts --diff", "file Dockerfile --project '*' --since 30d"],
		flags: { project: `${PROJECT_HELP}; '*' looks in every project`, changed: "Only sessions that changed the file", diff: "Show what each of these sessions changed in it", tag: "Only sessions with this tag", ...RANGE_FLAGS, limit: "How many sessions, 1 to 100 (default 20, or 5 with --diff)" },
		args: [1, 1],
		run: (config, [path], values) => fileHistory(config, path, { ...projectFilter(values), changed: values.changed || values.diff ? "true" : undefined,
			tag: values.tag, machine: values.machine, client: values.client, since: values.since, until: values.until, limit: String(limitOf(values, values.diff ? 5 : 20, 100)) }, values.diff),
	},
	recover: {
		summary: "Print a file as the AI tools left it, also when it is gone",
		usage: "recover [path]",
		examples: ["recover   (lists the files that are gone)", "recover src/main.ts", "recover src/main.ts > src/main.ts.old", "recover src/main.ts --until yesterday", "recover --in rescued   (writes every file that is gone into a new folder)", "recover notes.md --project '*' --machine laptop"],
		flags: { project: `${PROJECT_HELP}; '*' looks in every project`, until: "As it was before this time: today, yesterday, 12h, 7d or 2w ago, or a UTC date such as 2026-12-01", machine: "Only the file on this machine", client: RANGE_FLAGS.client, in: "Write the file, or without a path every file that is gone, into this new folder" },
		args: [0, 1],
		async run(config, [path], values) {
			if (path === undefined) {
				if (values.project !== undefined) throw new UsageError("without a path, recover compares the folder here with its own project, so --project does not apply");
				if (values.in === undefined) return lostFiles(config, { ...projectFilter(values), until: values.until, machine: values.machine, client: values.client });
			}
			if (values.in !== undefined) return recoverInto(config, path, values.in, { ...projectFilter(values), until: values.until, machine: values.machine, client: values.client });
			const { data, text, notes } = await recover(config, path!, { ...projectFilter(values), until: values.until, machine: values.machine, client: values.client });
			// Beside the text, so that the text alone goes into a file.
			if (!values.json) warn(notes.join("\n"));
			return { data, text };
		},
	},
	files: {
		summary: "List the files that were changed, latest first",
		usage: "files [words]",
		examples: ["files", "files --since yesterday", "files test --often", "files --session 0b9c2f6e", "files --project '*' --client codex"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, session: "Only this session, in any project. The start of its id is enough", tag: "Only sessions with this tag", ...RANGE_FLAGS, often: "Most changed first, not latest first", limit: "How many files, 1 to 100 (default 20)" },
		args: [0, Infinity],
		async run(config, words, values) {
			if (values.session !== undefined && values.project !== undefined) throw new UsageError("give --session or --project, not both");
			const found = await changedFiles(config, words, { ...(values.session === undefined ? projectFilter(values) : { session: values.session }), tag: values.tag, machine: values.machine, client: values.client,
				since: values.since, until: values.until, sort: values.often ? "often" : undefined, limit: String(limitOf(values, 20, 100)) });
			// A memory from before 2.85.0 passes over both.
			if ((values.often || words.length > 0) && !found.data.sort) throw new OldMemoryError();
			return found;
		},
	},
	commands: {
		summary: "List the shell commands that were run, latest first",
		usage: "commands [words]",
		examples: ["commands", "commands docker build", "commands --often", "commands --session 0b9c2f6e", "commands --script > setup.sh   (the newest session of the project)", "commands ssh --project '*' --since 30d"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, session: "Only this session, in any project. The start of its id is enough", tag: "Only sessions with this tag", ...RANGE_FLAGS, often: "Most run first, not latest first", script: "Print all commands of a session from first to last, as a shell script. Without --session: the newest of the project", limit: "How many commands, 1 to 100 (default 20)" },
		args: [0, Infinity],
		async run(config, words, values) {
			if (values.session !== undefined && values.project !== undefined) throw new UsageError("give --session or --project, not both");
			if (values.script) {
				const other = (["tag", "machine", "client", "since", "until", "often", "limit"] as const).find((flag) => values[flag] !== undefined);
				if (other) throw new UsageError(`--script prints one whole session, so it takes no --${other}`);
				return sessionScript(config, values.session ?? await newestSession(config, values), words);
			}
			const found = await ranCommands(config, words, { ...(values.session === undefined ? projectFilter(values) : { session: values.session }), tag: values.tag, machine: values.machine, client: values.client,
				since: values.since, until: values.until, sort: values.often ? "often" : undefined, limit: String(limitOf(values, 20, 100)) });
			// A memory from before 2.85.0 lists the latest first.
			if (values.often && !found.data.sort) throw new OldMemoryError();
			return found;
		},
	},
	follow: {
		summary: "Show new work of every machine as it is stored, until Ctrl+C",
		usage: "follow",
		examples: ["follow", "follow --project '*' --kind prompt", "follow --json --limit 0"],
		flags: { project: `${PROJECT_HELP}; '*' follows every project`, kind: "Only prompt, reply or tool", machine: "Only this machine", client: RANGE_FLAGS.client, limit: "How many past events to begin with, 0 to 100 (default 10)" },
		args: [0, 0],
		async run(config, _args, values) {
			await follow(config, { ...projectFilter(values), kind: kindOf(values), machine: values.machine, client: values.client },
				{ json: values.json === true, show: values.limit === "0" ? 0 : limitOf(values, 10, 100) });
			return { data: { ok: true }, text: "Stopped." };
		},
	},
	prompts: {
		summary: "List the prompts that were given more than once, most often first",
		usage: "prompts [words]",
		examples: ["prompts", "prompts --project '*' --since 30d", "prompts release"],
		flags: { project: `${PROJECT_HELP}; '*' counts in every project`, tag: "Only sessions with this tag", ...RANGE_FLAGS, limit: "How many prompts, 1 to 100 (default 20)" },
		args: [0, Infinity],
		run: (config, words, values) => repeatedPrompts(config, words, { ...projectFilter(values), tag: values.tag, machine: values.machine, client: values.client,
			since: values.since, until: values.until, limit: String(limitOf(values, 20, 100)) }),
	},
	code: {
		summary: "List the code that an AI gave in its replies, latest first",
		usage: "code [words]",
		examples: ["code", "code retry --language python", "code --session 0b9c2f6e", "code nginx --project '*' --raw > nginx.conf"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, session: "Only this session, in any project. The start of its id is enough", language: "Only this language, such as python or bash", tag: "Only sessions with this tag", ...RANGE_FLAGS, often: "Most frequent first, not latest first", raw: "Print only the code of the first match", limit: "How many blocks, 1 to 100 (default 5)" },
		args: [0, Infinity],
		run(config, words, values) {
			if (values.session !== undefined && values.project !== undefined) throw new UsageError("give --session or --project, not both");
			if (values.raw && (values.json || values.limit !== undefined)) throw new UsageError("--raw prints one block of code, so --json and --limit do not apply");
			return codeGiven(config, words, { ...(values.session === undefined ? projectFilter(values) : { session: values.session }), language: values.language, tag: values.tag, machine: values.machine, client: values.client,
				since: values.since, until: values.until, sort: values.often ? "often" : undefined, limit: values.raw ? "1" : String(limitOf(values, 5, 100)) }, values.raw ?? false);
		},
	},
	links: {
		summary: "List the web addresses in past work, latest first",
		usage: "links [words]",
		examples: ["links", "links github issues", "links --often", "links --session 0b9c2f6e", "links docs --project '*' --since 30d"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, session: "Only this session, in any project. The start of its id is enough", tag: "Only sessions with this tag", ...RANGE_FLAGS, often: "Most frequent first, not latest first", limit: "How many addresses, 1 to 100 (default 20)" },
		args: [0, Infinity],
		async run(config, words, values) {
			if (values.session !== undefined && values.project !== undefined) throw new UsageError("give --session or --project, not both");
			const found = await webLinks(config, words, { ...(values.session === undefined ? projectFilter(values) : { session: values.session }), tag: values.tag, machine: values.machine, client: values.client,
				since: values.since, until: values.until, sort: values.often ? "often" : undefined, limit: String(limitOf(values, 20, 100)) });
			// A memory from before 2.85.0 lists the latest first.
			if (values.often && !found.data.sort) throw new OldMemoryError();
			return found;
		},
	},
	browse: {
		summary: "Search and read the memory in a browser, on this machine",
		usage: "browse",
		examples: ["browse", "browse --no-open --port 8090   (on a box: forward the port with SSH)"],
		flags: { "no-open": "Only print the address, and open no browser", port: "Use this port (default: a free one)" },
		args: [0, 0],
		run(config, _args, values) {
			const port = Number(values.port ?? 0);
			if (values.port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new UsageError(`--port must be a whole number from 1 to 65535, not "${values.port}"`);
			return browse(config, !values["no-open"], port);
		},
	},
	brief: {
		summary: "Collect past work about a subject as one text, to paste into any AI chat",
		usage: "brief <words...>",
		examples: ["brief payment retries", "brief tunnel timeout --project '*' --limit 3", "brief release --tag acme > brief.md"],
		flags: { project: `${PROJECT_HELP}; '*' looks in every project`, tag: "Only sessions with this tag", ...RANGE_FLAGS, limit: "How many sessions, 1 to 20 (default 5)" },
		args: [1, Infinity],
		run: (config, words, values) => brief(config, words, { ...projectFilter(values), tag: values.tag, machine: values.machine, client: values.client, since: values.since, until: values.until }, limitOf(values, 5, 20)),
	},
	recap: {
		summary: "Show what was done on each day, as Markdown",
		usage: "recap",
		examples: ["recap", "recap --since today", "recap --project shop --during 2026-12 > december.md"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag", ...RANGE_FLAGS, since: `${SINCE_HELP} (default: today and the 6 days before)` },
		args: [0, 0],
		run: (config, _args, values) => recap(config, { project: values.project === "*" ? undefined : values.project, machine: values.machine,
			client: values.client, tag: values.tag, since: values.since, until: values.until }),
	},
	stats: {
		summary: "Count stored sessions and events, also per day",
		usage: "stats",
		examples: ["stats", "stats --project shop --since 30d", "stats --client codex --since 2026-12-01 --until 2027-01-01"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag", ...RANGE_FLAGS, since: `${SINCE_HELP} (default 7d)` },
		args: [0, 0],
		async run(config, _args, values) {
			const project = values.project === "*" ? undefined : values.project;
			const data = await api<Stats>(config, `/x/stats?${queryOf({ project, tag: values.tag, machine: values.machine, client: values.client, since: values.since, until: values.until, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}`, { timeoutMs: TIMEOUT_MS });
			checkTag(values.tag, data);
			// A memory from before 2.46.0 passes over the new filters, and counts too much.
			if ((values.machine ?? values.client ?? values.until) !== undefined && !data.days) throw new OldMemoryError();
			const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" });
			const older = (data.day_count ?? 0) - (data.days?.length ?? 0);
			const rows = (title: string, list: string[]) => (list.length > 0 ? ["", title, ...list.map((l) => `  ${l}`)] : []);
			return { data, text: [`Since ${time(data.since)} UTC${values.until === undefined ? "" : `, until ${values.until}`}: ${data.totals.sessions} sessions, ${data.totals.prompts} prompts, ${data.totals.events} events`,
				...rows("Days", [...(data.days ?? []).map((d) => `${weekday.format(new Date(`${d.day}T00:00:00Z`))} ${d.day}: ${d.sessions} sessions, ${d.prompts} prompts, ${d.events} events`),
					...(older > 0 ? [`${older} earlier days are not shown. See them with --until`] : [])]),
				...rows("Projects", data.projects.map((p) => `${p.project}: ${p.sessions} sessions, ${p.events} events`)),
				...rows("Machines", data.machines.map((m) => `${m.machine}: ${m.sessions} sessions, ${m.events} events`)),
				...rows("AI tools", (data.clients ?? []).map((c) => `${c.client}: ${c.sessions} sessions, ${c.events} events`)),
				...rows("Most used tools", data.tools.map((t) => `${t.tool}: ${t.calls}`)),
				...(data.database_bytes === undefined ? [] : ["", `The whole database takes ${(data.database_bytes / 1e6).toFixed(1)} MB.`])].join("\n") };
		},
	},
	tokens: {
		summary: "Show how many tokens the AI tools used, per model, day and project",
		usage: "tokens",
		examples: ["tokens", "tokens --since 30d", "tokens --project shop --since 2026-12-01 --until 2027-01-01", "tokens --since 30d --csv > tokens.csv", "tokens --since 30d --prices prices.json   (with what they cost)", "tokens --prices prices.json --save   (and from now on without --prices)", "tokens --during 2026 --per month", "tokens --during last-month --compare   (with the month before)", "tokens --during this-month --budget 50   (how much of 50 is used, at the saved prices)"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag", ...RANGE_FLAGS, since: `${SINCE_HELP} (default 7d)`, per: "Show weeks or months in place of days: week or month", compare: "Also show how much more or less it is than in the time just before, as long as this one", csv: "Print the days as comma-separated values", prices: "Also show the cost of each model, project and tag, at the prices in this JSON file (default: the saved ones, if any)", save: "Keep the prices of --prices on this machine, for the next times", budget: "Also show how much of this amount is used, and what is left. Needs prices" },
		args: [0, 0],
		run: async (config, _args, values) => {
			const per = perOf(values), filter = { project: values.project === "*" ? undefined : values.project, tag: values.tag, machine: values.machine, client: values.client, since: values.since, until: values.until };
			if (values.compare && values.csv) throw new UsageError("--compare and --csv can't be used together");
			if (values.save && values.prices === undefined) throw new UsageError("--save keeps the prices of --prices, so give both");
			if (values.save && values.csv) throw new UsageError("--save and --csv can't be used together");
			const prices = pricesAt(values.prices) ?? (!values.csv && existsSync(SAVED_PRICES) ? SAVED_PRICES : undefined);
			if (values.budget !== undefined && values.csv) throw new UsageError("--csv prints the days as they are, so --budget does not apply");
			const budget = values.budget === undefined ? undefined : amountOf(values.budget);
			if (budget !== undefined && prices === undefined) throw new UsageError("--budget needs the prices of the models. Give them with --prices prices.json, and keep them with --save");
			if (values.save) await savePrices(prices!);
			const found = await (values.compare ? comparedTokens(config, filter, prices, per) : tokens(config, filter, values.csv === true, prices, per)), shown = budget === undefined ? found : withAmount(found, budget);
			return values.save ? { ...shown, text: `${shown.text}\n\nThe prices are saved, and count from now on. To stop that, delete ${SAVED_PRICES}` } : shown;
		},
	},
	report: {
		summary: "Sum up the work of a week or a month as one text to send",
		usage: "report",
		examples: ["report", "report --project shop --during 2026-12 > december.md", "report --since 30d --html > report.html   (to print, or save as PDF)", "report --tag acme --since 30d   (one client, over several projects)", "report --tag acme --since 30d --rate 90   (with what it costs)", "report --since 30d --prices prices.json   (with what the AI models took and cost)"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag. To-do items have no tag, so they are left out", since: `${SINCE_HELP} (default: today and the 6 days before)`, until: RANGE_FLAGS.until, rate: "Also show what the time costs, at this amount for an hour, or at the saved one of the tag: saved", pause: "The longest pause that still counts as work, in minutes, from 1 to 240 (default 15)", round: "Round each day up to steps of this many minutes, from 1 to 60, such as 15, as on many bills", tokens: "Also show how many tokens the AI models read and wrote", prices: "The same, with their cost at the prices in this JSON file, or at the saved ones: saved", html: "Print a web page instead of Markdown" },
		args: [0, 0],
		run: async (config, _args, values) => report(config, { tokens: values.tokens, prices: pricesAt(values.prices), pause: values.pause === undefined ? undefined : pauseOf(values.pause), round: values.round === undefined ? undefined : roundOf(values.round), rate: await rateFor(config, values.rate, values.tag), project: values.project === "*" ? undefined : values.project, tag: values.tag, since: values.since, until: values.until }, values.html === true),
	},
	overview: {
		summary: "Show where every project stands: the last work and what is open",
		usage: "overview",
		examples: ["overview", "overview --limit 50", "overview --idle 2w --open   (what you left unfinished)"],
		flags: { idle: "Only projects without work for this long, such as 14d or 2w", open: "Only projects with open to-do items", limit: "How many projects, latest first, 1 to 50 (default 10)" },
		args: [0, 0],
		run: (config, _args, values) => overview(config, limitOf(values, 10, 50), new Date(), { idle: values.idle === undefined ? undefined : idleOf(values.idle), open: values.open }),
	},
	standup: {
		summary: "Sum up the last day with work, and what is in progress or due",
		usage: "standup",
		examples: ["standup", "standup --project shop", "standup --tag acme"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag. To-do items have no tag, so they are left out" },
		args: [0, 0],
		run: (config, _args, values) => standup(config, values.project === "*" ? undefined : values.project, values.tag),
	},
	when: {
		summary: "Show in which days, weeks or months something came up",
		usage: "when <words...>",
		examples: ["when redis", "when payment retries --project '*'", "when 'deploy* -docker' --since 2026-01-01"],
		flags: { project: `${PROJECT_HELP}; '*' searches every project`, kind: "Only in prompt, reply or tool", tag: "Only sessions with this tag", ...RANGE_FLAGS },
		args: [1, Infinity],
		run: (config, args, values) => when(config, args.join(" ").trim(), { ...projectFilter(values), kind: kindOf(values), tag: values.tag, machine: values.machine, client: values.client, since: values.since, until: values.until }),
	},
	hours: {
		summary: "Show how long was worked on each day and project",
		usage: "hours",
		examples: ["hours", "hours --during last-month", "hours --since 2026-01-01 --per month", "hours --compare   (with the 7 days before)", "hours --tag acme --since 30d", "hours --tag acme --during this-month --budget 40   (how much of 40 agreed hours is used)", "hours --by tag --during last-month --rate saved   (every client at once, each at its own rate)", "hours --by session --during last-week   (what took the most time)", "hours --pause 30   (a pause of up to 30 minutes still counts)", "hours --tag acme --during last-month --round 15 --rate 90   (each day in whole quarters of an hour)", "hours --tag acme --per month --since 60d --rate 90", "hours --project shop --since 2026-12-01 --until 2027-01-01 --csv > december.csv"],
		flags: { project: "Only this project (default: every project)", tag: "Only sessions with this tag", ...RANGE_FLAGS, since: `${SINCE_HELP} (default 7d)`, per: "Add the days up: week or month", rate: "Also show what the time costs, at this amount for an hour, or at the saved one of the tag: saved", compare: "Also show how much more or less it is than in the time just before, as long as this one", pause: "The longest pause that still counts as work, in minutes, from 1 to 240 (default 15)", round: "Round each day up to steps of this many minutes, from 1 to 60, such as 15, as on many bills", budget: "Also show how much of this many agreed hours is used, and what is left", by: "Show one line for each tag, client (AI tool), machine or session (the 100 longest), in place of the days", csv: "Print a table for a spreadsheet, as comma-separated values" },
		args: [0, 0],
		async run(config, _args, values) {
			if (values.csv && values.json) throw new UsageError("give --csv or --json, not both");
			const per = perOf(values);
			if (values.compare && values.csv) throw new UsageError("--csv prints the days as they are, so --compare does not apply");
			const filter = { project: values.project === "*" ? undefined : values.project, machine: values.machine, client: values.client, tag: values.tag, since: values.since, until: values.until, pause: values.pause === undefined ? undefined : pauseOf(values.pause) };
			if (values.by !== undefined) {
				const by = GROUPINGS.find((g) => g === values.by);
				if (by === undefined) throw new UsageError(`--by must be ${GROUPINGS.slice(0, -1).join(", ")} or ${GROUPINGS.at(-1)}, not "${values.by}"`);
				if (values.per !== undefined || values.compare || values.budget !== undefined || values.round !== undefined) throw new UsageError("--by shows no days, so --per, --compare, --budget and --round do not apply");
				return hoursBy(config, filter, by, values.csv ?? false, by === "tag" && values.rate === "saved" ? await savedRates(config) : await rateFor(config, values.rate, values.tag));
			}
			if (values.budget !== undefined && values.csv) throw new UsageError("--csv prints the days as they are, so --budget does not apply");
			const budget = values.budget === undefined ? undefined : budgetOf(values.budget), round = values.round === undefined ? undefined : roundOf(values.round), rate = await rateFor(config, values.rate, values.tag), result = values.compare ? comparedHours(config, filter, per, rate, new Date(), round) : hours(config, filter, values.csv ?? false, per, rate, round);
			return budget === undefined ? result : result.then((r) => withBudget(r, budget));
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
	name: {
		summary: "Give a session a name, shown in place of its first prompt",
		usage: "name <id> <words...>",
		examples: ["name 0b9c2f6e Payment retries", "name 0b9c2f6e --remove"],
		flags: { remove: "Take the name off" },
		args: [1, Infinity],
		run: (config, [id, ...words], values) => name(config, id, words, values.remove === true),
	},
	tag: {
		summary: "Give a session tags, to find related work again, or list the tags",
		usage: "tag [<id> <tags...> | <tags...> --project <name> | <tag> --to <new tag> | <tag> --rate <amount>]",
		examples: ["tag", "tag 0b9c2f6e release billing", "tag 0b9c2f6e billing --remove", "tag acme --project shop --since 2026-12-01   (every session of a project)", "tag acme --project shop --new   (and every new one from now on)", "tag relase --to release   (in every session)", "tag acme --rate 90   (what an hour costs, for hours and report with --rate saved)", "sessions --tag release --project '*'"],
		flags: { project: "With tags and no id: every session of this project, or of all with '*'. Alone: list only tags of this project", since: "With --project: only sessions active from this time, such as 7d or 2026-12-01", until: "With --project: only sessions from before this time", new: "With --project: give the tags to new sessions from now on, and change nothing that is stored", "dry-run": "With --project: say how many sessions it would be, and change nothing", remove: "Take these tags off, or all of them", to: "Give this tag another name, in every session that has it", rate: "Save what an hour of work with this tag costs, or none to take that off" },
		args: [0, Infinity],
		run(config, [id, ...words], values) {
			if (id === undefined) {
				if (values.remove) throw new UsageError("say of which session: tag <id> --remove");
				if (values.to !== undefined) throw new UsageError("say which tag: tag <old tag> --to <new tag>");
				if (values.rate !== undefined) throw new UsageError("say which tag: tag <tag> --rate <amount>");
				if (values.since !== undefined || values.until !== undefined || values["dry-run"] || values.new) throw new UsageError("say which tag: tag <tag> --project <name>");
				return tags(config, values.project === "*" ? undefined : values.project);
			}
			if (values.rate !== undefined) {
				if (words.length > 0 || Object.keys(values).some((flag) => flag !== "rate" && flag !== "json")) throw new UsageError("usage: extra-memory tag <tag> --rate <amount>");
				return saveRate(config, id, values.rate);
			}
			if (values.project !== undefined && values.to === undefined) {
				if (values.project.trim() === "") throw new UsageError("--project must name a project");
				if (values.new) {
					if (values.project === "*") throw new UsageError("--new needs the name of one project");
					if (values.since !== undefined || values.until !== undefined || values["dry-run"]) throw new UsageError("--new is about sessions to come, so --since, --until and --dry-run do not apply");
					return tagNew(config, [id, ...words], values.project.trim(), values.remove === true);
				}
				return tagAll(config, [id, ...words], { project: values.project === "*" ? undefined : values.project, since: values.since, until: values.until }, values.remove === true, values["dry-run"] === true);
			}
			if (values.since !== undefined || values.until !== undefined || values["dry-run"] || values.new) throw new UsageError("--since, --until, --dry-run and --new go with --project");
			if (values.to !== undefined) {
				if (values.project !== undefined) throw new UsageError("--to gives the tag another name in every project, so --project does not apply");
				if (words.length > 0 || values.remove) throw new UsageError("usage: extra-memory tag <old tag> --to <new tag>");
				return renameTag(config, id, values.to);
			}
			return tag(config, id, words, values.remove === true);
		},
	},
	move: {
		summary: "Put a session in another project",
		usage: "move <id> <project>",
		examples: ["move 0b9c2f6e shop", "sessions   (shows the ids)"],
		flags: {},
		args: [2, 2],
		run: (config, [id, to]) => move(config, id, to),
	},
	keep: {
		summary: "Say for how long sessions are kept, and delete older ones by themselves",
		usage: "keep [<time> | forever]",
		examples: ["keep", "keep 365d --dry-run", "keep 2y", "keep forever"],
		flags: { "dry-run": "Say what would be deleted, and change nothing", force: "Do not ask" },
		args: [0, 1],
		run: (config, [time], values) => keep(config, time, { dryRun: values["dry-run"] === true, force: values.force === true }),
	},
	space: {
		summary: "Show what takes the disk space of the memory",
		usage: "space",
		examples: ["space", "space --limit 30"],
		flags: { limit: "How many projects, AI tools and sessions, 1 to 100 (default 10)" },
		args: [0, 0],
		run: (config, _args, values) => space(config, limitOf(values, 10, 100)),
	},
	compact: {
		summary: "Give the disk space of deleted sessions back",
		usage: "compact",
		examples: ["compact"],
		flags: {}, args: [0, 0],
		run: (config) => compact(config),
	},
	machines: {
		summary: "List the machines, and rename one",
		usage: "machines [rename <name> <new name>]",
		examples: ["machines", "machines rename laptop-2 laptop"],
		flags: { "dry-run": "With rename: say what would change, and change nothing", force: "With rename: do not ask when the new name has work already" },
		args: [0, 3],
		run: (config, args, values) => machines(config, args, { dryRun: values["dry-run"] === true, force: values.force === true }),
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
		summary: "Delete a session, a to-do list, a whole project, or the old sessions or those with a tag",
		usage: "delete [id]",
		examples: ["delete 0b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11", "delete --list release", "delete --project old-shop --dry-run", "delete --project old-shop", "delete --before 365d --project '*' --dry-run", "delete --tag acme --dry-run   (every session with this tag)"],
		flags: { project: "Delete everything of this project. With --list or --tag, only that list or those sessions of it", tag: "Delete every session with this tag, of every project or of --project", list: "Delete this list, of the project of the current folder or of --project",
			before: "With --project: only sessions without work since this time, such as 365d ago or a UTC date. --project '*' means every project", machine: "With --before: only this machine", client: "With --before: only this AI tool",
			"dry-run": "Say what would be deleted, and delete nothing", force: "Do not ask first" },
		args: [0, 1],
		run: (config, [id], values) => remove(config, { id, tag: values.tag, project: values.project, list: values.list, before: values.before, machine: values.machine, client: values.client, dryRun: values["dry-run"] === true, force: values.force === true }),
	},
	undelete: {
		summary: "Bring deleted sessions back from the backups of this machine, or list those that can come back",
		usage: "undelete [id...]",
		examples: ["undelete", "undelete 0b9c2f6e", "undelete --project old-shop --dry-run", "undelete 0b9c2f6e --from extra-memory-20261228T100000Z.jsonl.gz"],
		flags: { project: "Every deleted session of this project that a backup holds", from: "Look only in this backup or export", "password-file": "The password of encrypted backups is in this file (default: the one that they are made with)", "dry-run": "Say what would come back, and change nothing" },
		args: [0, Infinity],
		run: (config, ids, values) => undelete(config, ids, { project: values.project, from: values.from, passwordFile: passwordFile(values), dryRun: values["dry-run"] === true }),
	},
	context: {
		summary: "Show a project's recent sessions and open lists",
		usage: "context",
		examples: ["context", "context --project shop --limit 3"],
		flags: { project: PROJECT_HELP, limit: "How many sessions, 1 to 30 (default 8)" },
		args: [0, 0],
		async run(config, _args, values) {
			const limit = limitOf(values, 8, 30);
			const data = await api<{ project: string; /** Missing from an API before 2.36.0. */ pinned?: Session[]; sessions: (Session & { files?: string[]; files_changed?: number })[]; work_state: List[] }>(config, `/x/context?${queryOf({ ...projectIn(values), limit })}`, { timeoutMs: TIMEOUT_MS });
			const { project } = data;
			if (data.sessions.length === 0 && data.work_state.length === 0) return { data, text: `Nothing stored for project ${project} yet.` };
			const pinned = (data.pinned ?? []).map((s) => `${time(s.last_ts)}  ${where(s)}  ${oneLine(s.first_prompt, 160)}\n  session ${s.session_id}`);
			const lines = [...(pinned.length > 0 ? ["Pinned", ...pinned, ""] : []), `Recent sessions in ${project} (UTC)`,
				...data.sessions.map((s) => {
					const changed = changedLine(s.files, s.files_changed);
					return `${time(s.last_ts)}  ${where(s)}  ${oneLine(s.first_prompt, 160)}${changed ? `\n  ${changed}` : ""}\n  session ${s.session_id}`;
				})];
			if (data.work_state.length > 0) lines.push("", "Open lists", ...renderLists(data.work_state));
			return { data, text: lines.join("\n") };
		},
	},
	lists: {
		summary: "Show to-do lists, and change their items",
		usage: "lists [add|start|done|drop <list> <task> | edit <list> <task> --to <text> | move <list> <task> --to <list> | rename <list> --to <name> | import <list> <file>]",
		examples: ["lists", "lists --list release --all", "lists --project '*'", "lists add release Test on a Mac --due 2027-01-31", "lists add ops Check the backups --every month   (comes back when it is done)", "lists --due 7d --project '*'   (what is due in the next 7 days, or overdue)", "lists done release mac   (words that only one item contains)", "lists edit release mac --to 'Test on an Intel Mac'", "lists move release mac --to later", "lists rename later --to 2027", "lists --markdown > todo.md", "lists --calendar --project '*' > due.ics   (for a calendar app)", "lists import release todo.md", "lists --finished --during last-week --project '*'"],
		flags: { project: `${PROJECT_HELP}; '*' shows the lists of every project`, list: "Only this list", all: "Include finished lists and items", due: "With add or start: the day by which the item is due (today, tomorrow, 3d, 2w or 2027-01-31), or none. Otherwise: only open items due by that day", every: "With add or start: how often the item comes back once it is done (day, week, month, year, 2w or 3m), or none", to: "With edit: the new text of the item. With move: the other list. With rename: the new name", markdown: "Print the items with check boxes, as Markdown", calendar: "Print the open items with a due day as a calendar file (.ics)", "dry-run": "With import: say what would change, and change nothing", finished: "Show the items that were finished, by day", since: `With --finished: ${SINCE_HELP[0].toLowerCase()}${SINCE_HELP.slice(1)} (default 7d)`, until: "With --finished: before this time, written like --since" },
		args: [0, Infinity],
		async run(config, args, values) {
			if (values.finished) {
				const other = (["all", "due", "every", "to", "markdown", "calendar", "dry-run"] as const).find((flag) => values[flag] !== undefined);
				if (args.length > 0 || other !== undefined) throw new UsageError(`--finished only shows items, so ${other === undefined ? `"${args[0]}"` : `--${other}`} does not apply`);
				return finishedItems(config, projectIn(values), { since: values.since, until: values.until }, values.list);
			}
			if (values.since !== undefined || values.until !== undefined) throw new UsageError("--since, --until and --during go with --finished");
			if (args.length > 0) {
				if (values.list !== undefined || values.all) throw new UsageError("--list and --all only choose what is shown. Name the list after the action: lists done <list> <task>");
				if (values.markdown || values.calendar) throw new UsageError(`--${values.markdown ? "markdown" : "calendar"} only chooses how the lists are shown`);
				const other = args[0] === "move" || args[0] === "rename";
				if (values.to !== undefined && args[0] !== "edit" && !other) throw new UsageError("--to goes with edit, move and rename");
				if (args[0] === "import") {
					if (args.length > 3 || values.due !== undefined || values.every !== undefined) throw new UsageError("usage: extra-memory lists import <list> <file>");
					return importList(config, projectIn(values), args[1], args[2], values["dry-run"] === true);
				}
				if (values["dry-run"]) throw new UsageError("--dry-run goes with import");
				if ((args[0] === "edit" || other) && values.due !== undefined) throw new UsageError("--due goes with add or start");
				if ((args[0] === "edit" || other) && values.every !== undefined) throw new UsageError("--every goes with add or start");
				const { data, change } = args[0] === "edit" ? await editItem(config, projectIn(values), args.slice(1), values.to) : other ? await moveItem(config, projectIn(values), args, values.to) : await changeList(config, projectIn(values), args, values.due, values.every);
				return { data, text: [change, ...(data.lists.length === 0 ? [`Nothing is open in this list of project ${data.project} any more.`] : renderLists(data.lists))].join("\n") };
			}
			if (values["dry-run"]) throw new UsageError("--dry-run goes with import");
			if (values.to !== undefined) throw new UsageError("--to goes with edit, move and rename");
			if (values.every !== undefined) throw new UsageError("--every goes with add or start");
			if (values.calendar && (values.markdown || values.all)) throw new UsageError(`--calendar prints only open items, as a calendar file, so --${values.markdown ? "markdown" : "all"} does not apply`);
			const render = (lists: List[]) => (values.markdown ? checkboxes(lists) : renderLists(lists).join("\n"));
			if (values.due !== undefined && values.all) throw new UsageError("--due shows only open items, so --all does not apply");
			const by = values.due === undefined ? undefined : dueDay(values.due), query = new URLSearchParams(projectIn(values));
			if (values.list) query.set("list", values.list);
			if (values.all) query.set("include_closed", "true");
			const data = await api<{ project: string | null; lists: List[] }>(config, `/x/work-state?${query}`, { timeoutMs: TIMEOUT_MS });
			if (values.calendar) {
				const due = data.lists.map((l) => ({ ...l, items: l.items.filter((i) => by === undefined || (dueOf(i) ?? "9999") <= by) })), made = calendar(due, data.project);
				if (made === null) throw new ListError(`No open item has a due day${by === undefined ? "" : ` by ${by}`} in ${data.project === null ? "any project" : `project ${data.project}`}.\nGive one with: extra-memory lists start <list> <task> --due 2027-01-31`);
				return { data: { project: data.project, events: made.events, calendar: made.text }, text: made.text };
			}
			if (by !== undefined) {
				const lists = data.lists.map((l) => ({ ...l, items: l.items.filter((i) => (dueOf(i) ?? "9999") <= by) })).filter((l) => l.items.length > 0);
				return { data: { ...data, due: by, lists }, text: lists.length === 0 ? `Nothing is due by ${by} in ${data.project === null ? "any project" : `project ${data.project}`}.` : render(lists) };
			}
			return { data, text: data.lists.length === 0 ? `No ${values.all ? "" : "open "}lists in ${data.project === null ? "any project" : `project ${data.project}`}.` : render(data.lists) };
		},
	},
	start: {
		summary: "Show what a new AI session gets from the memory, and set how much",
		usage: "start [<number of sessions> | on | off]",
		examples: ["start", "start 3", "start off", "start on"],
		flags: { project: PROJECT_HELP },
		args: [0, 1],
		run(config, [wanted], values) {
			if (wanted !== undefined && values.project !== undefined) throw new UsageError("the setting is for every project on this machine, so --project does not apply");
			return start(config, wanted, projectIn(values));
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
		examples: ["note Port 8082 is taken by the old proxy", "note --project shop Deploy only after 18:00", "note --pin Never deploy on a Friday", "note --tag acme The client wants invoices monthly", "note --pin --until 2027-01-05 No deploys, the team is away", "note --edit note:0b9c2f6e Port 8082 is free again", "note - < decision.md"],
		flags: { project: PROJECT_HELP, pin: "Also pin it, so that every new session of the project sees it", until: `With --pin: ${PIN_UNTIL[0].toLowerCase()}${PIN_UNTIL.slice(1)}`, tag: "Give the note this tag. Several: --tag acme,billing", edit: "Put this text in the note with this id instead. The old text is gone" },
		args: [1, Infinity],
		run(config, args, values) {
			if (values.until !== undefined && !values.pin) throw new UsageError("--until says when a pin ends, so it needs --pin");
			const tags = (values.tag ?? "").split(/[,\s]+/).filter(Boolean);
			if (values.tag !== undefined && tags.length === 0) throw new UsageError("--tag must name a tag");
			if (values.edit === undefined) return note(config, args, values.project, values.pin === true, undefined, undefined, values.until === undefined ? undefined : endOf(values.until), tags);
			if (values.project !== undefined || values.pin || tags.length > 0) throw new UsageError("--edit only changes the text: use move for the project, pin for the pin, and tag for the tags");
			return editNote(config, values.edit, args);
		},
	},
	notes: {
		summary: "List your notes, newest first",
		usage: "notes [words]",
		examples: ["notes", "notes port", "notes --tag acme --project '*'", "notes --during last-month", "notes --project '*' --markdown > notes.md"],
		flags: { project: `${PROJECT_HELP}; '*' lists every project`, tag: "Only notes with this tag", machine: "Only notes written on this machine", since: SINCE_HELP, until: RANGE_FLAGS.until, markdown: "Print each note in full, as Markdown", limit: "How many notes, 1 to 50 (default 20). With --markdown and no words: 1 to 500 (default 500)" },
		args: [0, Infinity],
		run(config, words, values) {
			const markdown = values.markdown === true, most = markdown && words.length === 0 ? 500 : 50;
			return notes(config, words, { ...projectFilter(values), tag: values.tag, machine: values.machine, since: values.since, until: values.until }, limitOf(values, markdown ? most : 20, most), markdown);
		},
	},
	pin: {
		summary: "Show a session or note to every new session of its project",
		usage: "pin [id]",
		examples: ["pin", "pin 0b9c2f6e", "pin 0b9c2f6e --until 2027-01-31", "pin 0b9c2f6e --remove"],
		flags: { project: `Without an id: ${PROJECT_HELP[0].toLowerCase()}${PROJECT_HELP.slice(1)}; '*' lists the pins of every project`, remove: "Take the pin off. The session stays stored", until: PIN_UNTIL },
		args: [0, 1],
		run: (config, [id], values) => {
			if (id !== undefined && values.project !== undefined) throw new UsageError("give a session id or --project, not both");
			if (id === undefined && values.remove) throw new UsageError("say which pin to take off: pin <id> --remove. See the ids with: extra-memory pin");
			if (values.until !== undefined && (id === undefined || values.remove)) throw new UsageError("--until says when a new pin ends: pin <id> --until <time>");
			return pin(config, id, values.remove === true, projectFilter(values), values.until === undefined ? undefined : endOf(values.until));
		},
	},
	redact: {
		summary: "Remove known secrets, or a text you name, from what is already stored",
		usage: "redact [text...|-]",
		examples: ["redact --dry-run", "redact", "redact Jane Doe --dry-run", "redact - --force < secret.txt"],
		flags: { "dry-run": "Count what would change, and change nothing", force: "Do not ask first" },
		args: [0, Infinity],
		run: (config, words, values) => redactStored(config, words, values["dry-run"] === true, values.force === true),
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
		examples: ["setup --dry-run", "setup", "setup --remove", "setup --new-token"],
		flags: { "dry-run": "Say what would change, and change nothing", remove: "Stop the memory and do not start it at login. Keeps the data", "new-token": "Replace the token of the memory. Every other machine must be connected again" },
		args: [0, 0],
		local: true,
		run(_config, _args, values) {
			if (values.remove && values["new-token"]) throw new UsageError("give --remove or --new-token, not both");
			return (values.remove ? removeSetup : values["new-token"] ? newToken : setup)(values["dry-run"] === true);
		},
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
		summary: "Save the whole memory, one project, or the sessions of a tag or a time, to one file",
		usage: "export [file]",
		examples: ["export", "export ~/memory.jsonl.gz", "export --project shop", "export --tag acme acme.jsonl.gz", "export --since 2026-12-01 --until 2027-01-01 december.jsonl.gz", "export ~/Documents/memory --markdown", "export --password-file ~/memory-password"],
		flags: { project: "Only this project (default: the whole memory)", tag: "Only sessions with this tag, without to-do lists and pins", since: "Only sessions with work since this time, in full: today, yesterday, 12h, 7d or 2w ago, or a UTC date such as 2026-12-01. Without to-do lists and pins", until: "Only sessions that began before this time, written like --since", markdown: "Write each session as a Markdown file into a folder, to read or search elsewhere", force: "Replace the file if it exists. With --markdown: write every file again", "password-file": "Encrypt with the password in this file" },
		args: [0, 1],
		run(config, [given], values) {
			const tag = values.tag?.trim();
			if (tag === "") throw new UsageError("--tag must name a tag");
			const time = { ...(values.since === undefined ? {} : { since: values.since }), ...(values.until === undefined ? {} : { until: values.until }) };
			if (values.markdown) {
				if (!given?.trim()) throw new UsageError("--markdown needs a folder: extra-memory export <folder> --markdown");
				if (values["password-file"] !== undefined) throw new UsageError("--markdown writes files that can be read, so --password-file does not apply");
				const only = values.project?.trim();
				if (only === "") throw new UsageError("--project must name a project");
				return exportMarkdown(config, given, only === "*" ? undefined : only, values.force === true, tag, time);
			}
			const file = given ?? `${exportName()}${passwordFile(values) ? ".enc" : ""}`, { project } = values;
			if (project?.trim() === "") throw new UsageError("--project must name a project");
			if (tag !== undefined || values.since !== undefined || values.until !== undefined) return exportSessions(config, { ...time, ...(tag === undefined ? {} : { tag }), ...(project === undefined || project === "*" ? {} : { project: project.trim() }) }, file, values.force === true, passwordFile(values));
			if (project === undefined || project === "*") return exportTo(config, file, values.force === true, passwordFile(values));
			return exportProject(config, project.trim(), file, values.force === true, passwordFile(values));
		},
	},
	import: {
		summary: "Add an exported file, a folder of Markdown files, or your chats of ChatGPT, Claude, Gemini, Grok or DeepSeek, to the memory",
		usage: "import <file>",
		examples: ["import extra-memory-20261228T100000Z.jsonl.gz", "import --dry-run memory.jsonl", "import docs/decisions", "import ~/Downloads/chatgpt-export.zip", "import ~/Downloads/claude-export.zip --project ideas"],
		flags: { project: "Store the notes or the chats under this project (default for Markdown files: that of their folder; for chats: chatgpt, claude-ai, gemini-app, grok or deepseek)", "dry-run": "Check the file, and import nothing", "password-file": "The password of an encrypted file is in this file" },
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
	uninstall: {
		summary: "Disconnect AI tools from the memory",
		usage: "uninstall <tool...>",
		examples: ["uninstall codex --dry-run", "uninstall codex gemini"],
		flags: { "dry-run": "Say what would change, and change nothing" },
		args: [1, Infinity],
		local: true,
		async run(_config, args, values) {
			const unknown = args.find((name) => !Object.hasOwn(CLIENTS, name));
			if (unknown !== undefined) throw new UsageError(`unknown tool "${unknown}". Known: ${Object.keys(CLIENTS).join(", ")}`);
			return (await import("./uninstall")).uninstall(args, values["dry-run"] === true);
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
		summary: "Print a script that completes commands, flags and names with Tab",
		usage: "completion <bash|zsh|fish>",
		examples: ["completion zsh", "completion fish > ~/.config/fish/completions/extra-memory.fish"],
		flags: {},
		args: [1, 1],
		local: true,
		run: async (_config, [shell]) => {
			if (isKind(shell)) { const found = await names(shell, Object.keys(CLIENTS)); return { data: { kind: shell, names: found }, text: found.join("\n") }; }
			const script = completion(shell, completable()); return { data: { shell, script }, text: script };
		},
	},
	doctor: {
		summary: "Check that this machine can reach its memory",
		usage: "doctor",
		examples: ["doctor", "doctor --fix", "doctor --backups", "doctor --json"],
		flags: { fix: "Repair what can be repaired from here: missing hooks, and sessions that wait to be stored", "dry-run": "With --fix: say what would be done, and change nothing", backups: "Also read the newest backup on this machine in full, as a restore would" },
		args: [0, 0],
		run: (config, _args, values) => doctor(config, values.fix === true, values["dry-run"] === true, values.backups === true),
	},
};

/** What a shell can complete as the first word after a command. */
const WORDS: Record<string, string[]> = { projects: ["add", "remove", "rename"], machines: ["rename"], private: ["add", "remove"], keep: ["forever"], start: ["on", "off"], copies: ["on", "off"], lists: ["add", "start", "done", "drop"], completion: ["bash", "zsh", "fish"], install: Object.keys(CLIENTS), uninstall: Object.keys(CLIENTS) };

const completable = () => Object.entries(COMMANDS).map(([name, c]) => ({ name, summary: c.summary, words: WORDS[name] ?? [],
	flags: [...Object.entries(c.flags), ["json", "Print JSON"], ["help", "Show help"]].map(([flag, help]) => {
		const option = OPTIONS[flag as Flag];
		return { name: flag!, help: help!, value: option.type === "string", ...("short" in option ? { short: option.short } : {}) };
	}) }));

const flagLine = (name: Flag, help: string) => {
	const option = OPTIONS[name];
	const left = `${"short" in option ? `-${option.short}, ` : "    "}--${name}${option.type === "string" ? " <value>" : ""}`;
	return `  ${left.padEnd(24)}  ${help}`;
};
const COMMON_FLAGS = [flagLine("json", "Print JSON"), flagLine("help", "Show this help")];

// One flag for both ends of a time, for each command that takes both.
for (const { flags } of Object.values(COMMANDS)) if (flags.since !== undefined && flags.until !== undefined) flags.during = "In place of --since and --until: last-month, this-week, yesterday, 2026-12 or the like, by the clock of this machine";

/** The commands by what someone wants to do. One that stands in no group is shown last. */
export const GROUPS: Record<string, string[]> = {
	"Find past work": ["search", "show", "session", "sessions", "related", "brief", "browse", "follow"],
	"See what was done": ["recap", "standup", "report", "overview", "when", "hours", "tokens", "stats", "file", "files", "changes", "why", "recover", "commands", "code", "links", "prompts"],
	"Go on with work": ["resume", "context", "start", "recall", "lists"],
	"Write down and put in order": ["note", "notes", "pin", "name", "tag", "move", "projects", "machines"],
	"Delete and protect": ["delete", "undelete", "keep", "redact", "private", "space", "compact"],
	"Set up and connect": ["demo", "setup", "serve", "install", "uninstall", "doctor", "update", "completion"],
	"Back up and carry over": ["export", "import", "copies", "restore"],
};

const commandLine = (name: string) => `  ${name.padEnd(12)}${COMMANDS[name]!.summary}`;

/** Commands with a word in their name, summary or flags, for who does not know the name. */
export function commandsAbout(word: string): string[] {
	const wanted = word.toLowerCase();
	const about = (texts: string[]) => texts.some((text) => text.toLowerCase().includes(wanted));
	const near = Object.entries(COMMANDS).filter(([name, c]) => about([name, c.summary])).map(([name]) => name);
	return near.length > 0 ? near : Object.entries(COMMANDS).filter(([, c]) => about(Object.values(c.flags))).map(([name]) => name);
}

export function help(name?: string): string {
	const command = name === undefined ? undefined : COMMANDS[name];
	if (!command) {
		return ["Search and read the shared memory of your AI sessions.", "",
			"Usage: extra-memory <command> [flags]", "",
			"Examples:", "  extra-memory search tunnel timeout", "  extra-memory context", "",
			"Commands:", ...[...Object.entries(GROUPS), ["More", Object.keys(COMMANDS).filter((n) => !Object.values(GROUPS).flat().includes(n))] as const]
				.filter(([, names]) => names.length > 0).flatMap(([title, names]) => ["", title, ...names.map(commandLine)]), "",
			"Flags:", ...COMMON_FLAGS, flagLine("version", "Show the version"), "",
			"Run 'extra-memory help <command>' for one command, or 'extra-memory help <word>' to find one.", `Docs: ${DOCS}`].join("\n");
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
	if (message.includes('404: {"error":"machine not found"}')) return "No machine has that name.\nFind names with: extra-memory machines";
	if (message.includes('404: {"error":"list not found"}')) return "This project has no list with that name.\nFind names with: extra-memory lists --all";
	if (message.includes('404: {"error":"tag not found"}')) return "No session has that tag.\nSee all tags with: extra-memory tag";
	if (message.includes('404: {"error":"project not found"}')) return "Nothing is stored for a project with that name.\nFind names with: extra-memory projects";
	if (/^\/x\/session 404|\/x\/session\?.* 404: /.test(message) || message.includes('404: {"error":"session not found"}')) return "No session has that id.\nFind ids with: extra-memory search <words>";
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
		for (const flag of ["since", "until", "before"] as const) if (values[flag] !== undefined) values[flag] = dayStart(values[flag]);
		let [name, ...args] = parsed.positionals;
		if (values.version) { console.log(version); return 0; }
		if (name === "help") { values.help = true; [name, ...args] = args; }
		if (name === undefined) {
			if (values.help || argv.length === 0) { console.log(help()); return 0; }
			throw new UsageError("a command is required");
		}
		if (!Object.hasOwn(COMMANDS, name)) {
			const about = values.help && name.length > 2 ? commandsAbout(name) : [];
			if (about.length > 0) { console.log([`Commands that have to do with "${name}":`, "", ...about.map(commandLine), "", "Run 'extra-memory help <command>' for one command."].join("\n")); return 0; }
			const near = suggest(name);
			throw new UsageError(`unknown command "${name}"${near ? `. Did you mean "${near}"?` : ""}`);
		}
		if (values.help) { console.log(help(name)); return 0; }
		const command = COMMANDS[name];
		for (const flag of Object.keys(values)) {
			if (flag !== "json" && !(flag in command.flags)) throw new UsageError(`--${flag} does not apply to "${name}"`);
		}
		if (values.during !== undefined) {
			if (values.since !== undefined || values.until !== undefined) throw new UsageError("give --during, or --since and --until, not both");
			const period = periodAt(values.during);
			if (!period) throw new UsageError(`--during must be ${PERIOD_FORMS}, not "${values.during}"`);
			values.since = period.since;
			if (period.until !== undefined) values.until = period.until;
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
