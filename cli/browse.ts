/**
 * `extra-memory browse`: search and read the memory in a browser. A small server for this machine only, while the command
 * runs. The pages are plain HTML without scripts, so they work with a keyboard, a screen reader and large text, and stored
 * text cannot run anything. They only read.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { api, dayStart, periodAt, type ClientConfig } from "../client/common";
import { byDue, dueNote } from "../client/due";
import { brief } from "./brief";
import { isFile, sessionChanges } from "./changes";
import { length, rateOf } from "./hours";
import type { List } from "./lists";
import { ago, overview } from "./overview";
import { webPage } from "./page";
import { plain, warn } from "./print";
import type { Entry } from "./recap";
import { recover } from "./recover";
import { during, report, time, totals, usedLine } from "./report";
import { resumeCommand } from "./resume";
import { transcript, withoutTags } from "./transcript";
import { size, type Space } from "./space";
import { costLine, costs, projectCosts, readPrices, SAVED_PRICES, savedPrices, short as rounded, tagCosts, tokenLine, type SessionTokens, type Sum, type Tokens } from "./tokens";
import { InputError, UsageError } from "./usage";
import { periodsBetween, when as cameUp } from "./when";
import { why } from "./why";

interface Session { tokens?: SessionTokens | null; tags?: string[]; cwd?: string | null; session_id: string; project: string; machine: string; client?: string | null; first_ts: string; last_ts: string; events: number; first_prompt: string | null; last_reply?: string | null }
interface Event { uuid: string; ts: string; kind: string; tool: string | null; text: string; length?: number }
interface Hit extends Event { session_id: string; project: string; machine: string; client?: string | null }
interface Changed { path: string; project: string; changes: number; sessions: number; last_ts: string; event: string }
interface Ran { command: string; project: string; runs: number; sessions: number; last_ts: string; machine: string; event: string }
interface Related { session_id: string; machine: string; client: string | null; last_ts: string; first_prompt: string | null; files_shared: number; files: string[] }
interface Block { language: string | null; code: string; project: string; times: number; last_ts: string; machine: string; event: string }
interface Link { url: string; project: string; times: number; sessions: number; last_ts: string; event: string }
interface Note { session_id: string; project: string; machine: string; ts: string; text: string }
interface Pinned { session_id: string; project: string; machine: string; client: string | null; last_ts: string; first_prompt: string; until?: string | null }
interface Asked { prompt: string; times: number; sessions: number; projects: number; last_ts: string; project: string; machine: string; event: string }
interface Counted { sessions: number; events: number }
interface Stats { totals: { sessions: number; prompts: number; events: number }; days: (Counted & { day: string; prompts: number })[]; day_count: number; projects: (Counted & { project: string })[]; machines: (Counted & { machine: string })[]; clients: (Counted & { client: string })[]; tools: { tool: string; calls: number }[] }
interface Found { session_id: string; project: string; machine: string; client: string | null; last_ts: string; calls: number; changes: number; event: string; first_prompt: string | null }

/** Stored text as one short line. */
const short = (text: string, max: number) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max)}…` : line;
};
/** What a link says. Never empty, because a screen reader reads links on their own. */
const label = (text: string | null, otherwise: string) => short(text ?? "", 160) || otherwise;

const TIMEOUT_MS = 30_000, PAGE = 50;
const KINDS = ["prompt", "reply", "tool"];

/** Markup that is safe to join. Everything else goes through `html`, which escapes it. */
class Safe { constructor(readonly text: string) {} }
type Part = Safe | string | number | null | undefined | false | Part[];
const escape = (s: string) => plain(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const render = (part: Part): string => (part instanceof Safe ? part.text : Array.isArray(part) ? part.map(render).join("")
	: part === null || part === undefined || part === false ? "" : escape(String(part)));
const html = (strings: TemplateStringsArray, ...parts: Part[]) => new Safe(strings.reduce((out, s, i) => out + render(parts[i - 1]) + s));

const STYLE = `:root{color-scheme:light dark;--bg:#fff;--text:#1f2328;--soft:#57606a;--line:#8c959f;--link:#0b5fa5;--box:#f6f8fa;--add:#dafbe1;--del:#ffebe9}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--text:#e6edf3;--soft:#a3adb8;--line:#6e7681;--link:#7cc0ff;--box:#1b2027;--add:#12381f;--del:#4c1a1d}}
*{box-sizing:border-box}body{margin:0 auto;max-width:60rem;padding:1rem;background:var(--bg);color:var(--text);font:1rem/1.5 system-ui,sans-serif}
a{color:var(--link)}:focus-visible{outline:3px solid var(--link);outline-offset:2px}h1{font-size:1.5rem}h2{font-size:1.15rem;margin:1.5rem 0 .25rem}h3{font-size:1rem;margin:.75rem 0 .25rem}
.skip{position:absolute;left:-99rem}.skip:focus{left:1rem;background:var(--bg);padding:.5rem}.soft{color:var(--soft);margin:0}
form{display:flex;flex-wrap:wrap;gap:.75rem;align-items:end}label{display:block}input,select,button,textarea{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:.4rem;padding:.4rem .6rem;min-height:2.75rem;max-width:100%}
input[type=checkbox]{min-height:0;width:1.25rem;height:1.25rem;vertical-align:middle}.words{flex:1 1 16rem}.words input,textarea{width:100%}ol,ul{padding:0;list-style:none}li{border-top:1px solid var(--line);padding:.75rem 0;overflow-wrap:anywhere}li p{margin:.25rem 0}
pre{background:var(--box);border:1px solid var(--line);border-radius:.4rem;padding:.75rem;white-space:pre-wrap;overflow-wrap:anywhere;font:.9rem/1.45 ui-monospace,monospace}pre.said{font:inherit}
table{border-collapse:collapse;width:100%;margin:1.5rem 0 .5rem}caption{text-align:start;font-weight:700;font-size:1.15rem}th,td{border-bottom:1px solid var(--line);padding:.4rem .5rem .4rem 0;text-align:start;vertical-align:top;overflow-wrap:anywhere}thead th{color:var(--soft);overflow-wrap:normal}tbody th{font-weight:400}td{white-space:nowrap}meter{display:block;width:100%;min-width:4rem}
.add,.del{display:block}.add{background:var(--add)}.del{background:var(--del)}.hit pre{border:3px solid var(--link)}nav a{display:inline-block;margin-right:1rem}a[aria-current]{font-weight:700;text-decoration:none}`;
const HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
	"Content-Security-Policy": `default-src 'none'; style-src 'sha256-${new Bun.CryptoHasher("sha256").update(STYLE).digest("base64")}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` };

const page = (title: string, body: Part, status = 200) => new Response(html`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} - extra-memory</title><style>${new Safe(STYLE)}</style></head>
<body><a class="skip" href="#main">Skip to the content</a><header><nav aria-label="Main"><a href="/">extra-memory</a> <a href="/projects">Projects</a> <a href="/days">Days</a> <a href="/report">Report</a> <a href="/lists">To-do lists</a> <a href="/files">Changed files</a> <a href="/commands">Commands</a> <a href="/code">Code</a> <a href="/links">Web addresses</a> <a href="/notes">Notes and pins</a> <a href="/prompts">Repeated prompts</a> <a href="/brief">Text for an AI chat</a> <a href="/stats">Numbers</a></nav></header><main id="main"><h1>${title}</h1>${body}</main></body></html>`.text, { status, headers: HEADERS });

const clock = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short" });
const when = (ts: string) => html`<time datetime="${new Date(ts).toISOString()}">${clock.format(new Date(ts))}</time>`;
/** The time only, below a heading that says the day. */
const hour = (ts: string) => clock.format(new Date(ts)).slice(-5);
const place = (s: { machine: string; client?: string | null; project: string }) => `${s.project}, on ${s.machine}${s.client ? ` (${s.client})` : ""}`;
const link = (path: string, args: Record<string, string | number | undefined>) =>
	`${path}?${new URLSearchParams(Object.entries(args).filter(([, v]) => v !== undefined && v !== "").map(([k, v]): [string, string] => [k, String(v)]))}`;
const sessionList = (sessions: Session[]) => html`<ul>${sessions.map((s) => html`<li><p dir="auto"><a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a></p>
<p class="soft">${when(s.last_ts)}, ${place(s)}${s.tags?.map((t) => html`, <a href="${link("/", { tag: t })}">#${t}</a>`)}</p>${s.last_reply && html`<p dir="auto">${short(s.last_reply, 240)}</p>`}</li>`)}</ul>`;

type Get = <T>(path: string, body?: unknown) => Promise<T>;

/** The choices that more than one page has. */
async function choices(get: Get, q: URLSearchParams) {
	const { projects } = await get<{ projects: { project: string }[] }>("/x/projects");
	const option = (value: string, text: string, name: string) => html`<option value="${value}"${new Safe(q.get(name) === value ? " selected" : "")}>${text}</option>`;
	return { option,
		project: html`<div><label for="project">Project</label><select id="project" name="project"><option value="">Every project</option>${projects.map((p) => option(p.project, p.project, "project"))}</select></div>`,
		since: html`<div><label for="since">Since</label><select id="since" name="since"><option value="">Any time</option>${[["today", "Today"], ["7d", "7 days ago"], ["30d", "30 days ago"], ["365d", "A year ago"]].map(([v, t]) => option(v, t, "since"))}</select></div>` };
}

async function searchForm(get: Get, q: URLSearchParams) {
	const [{ option, project, since }, { tags }] = await Promise.all([choices(get, q), get<{ tags: { tag: string }[] }>("/x/tags")]);
	return html`<form action="/" role="search"><div class="words"><label for="q">Words to find</label><input id="q" name="q" type="search" value="${q.get("q")}"></div>
${project}
<div><label for="kind">Kind</label><select id="kind" name="kind"><option value="">Everything</option>${[["prompt", "Prompts"], ["reply", "Replies"], ["tool", "Tool calls"]].map(([v, t]) => option(v, t, "kind"))}</select></div>
${since}
${tags.length > 0 && html`<div><label for="tag">Tag</label><select id="tag" name="tag"><option value="">Any or none</option>${tags.map((t) => option(t.tag, t.tag, "tag"))}</select></div>`}
<div><label for="sort">First</label><select id="sort" name="sort">${[["", "The newest"], ["oldest", "The oldest"], ["relevance", "The best match"]].map(([v, t]) => option(v!, t!, "sort"))}</select></div>
<div><label><input type="checkbox" name="exact" value="true"${new Safe(q.get("exact") === "true" ? " checked" : "")}> Exactly this text</label></div>
<div><label><input type="checkbox" name="per" value="session"${new Safe(q.get("per") === "session" ? " checked" : "")}> One for each session</label></div>
<button type="submit">Search</button></form>`;
}

const openLists = (lists: List[]) => html`<ul>${lists.map((l) => html`<li><p>${l.list}</p>${byDue(l.items).map((i) => html`<p dir="auto">${String(i.status ?? "todo")}: ${short(String(i.task), 300)}${dueNote(i)}</p>`)}</li>`)}</ul>`;

async function home(get: Get, q: URLSearchParams): Promise<Response> {
	const words = q.get("q")?.trim(), project = q.get("project") || undefined, kind = q.get("kind") || undefined, tag = q.get("tag") || undefined, exact = q.get("exact") === "true" || undefined, per = q.get("per") === "session" ? "session" : undefined;
	// An exact text has no better or worse matches.
	const sort = exact && q.get("sort") === "relevance" ? undefined : q.get("sort") || undefined;
	const since = q.get("since") ? dayStart(q.get("since")!) : undefined;
	const form = await searchForm(get, q);
	if (words) {
		const { results, try: wider, respelled } = await get<{ results: (Hit & { matches?: number })[]; try?: string; respelled?: object }>("/x/search", { query: words, project, kind, tag, since, sort, exact, per, limit: 50 });
		const first = `The ${sort === "oldest" ? "oldest" : sort === "relevance" ? "best" : "newest"} 50 ${per ? "sessions" : "matches"}`, found = per ? count(results.length, "session") : `${results.length} ${results.length === 1 ? "match" : "matches"}`;
		return page(`Search: ${words}`, [form, html`<h2>${results.length === 0 ? "Nothing found" : results.length === 50 ? first : found}</h2>${wider && html`<p>${respelled ? "Did you mean" : "Wider"}: <a href="${link("/", { q: wider, project, kind, tag, since: q.get("since") || undefined, sort, per })}">${label(wider, "search again")}</a></p>`}${results.length > 0 && !exact && html`<p><a href="${link("/when", { q: words, project })}">When it came up</a></p>`}
<ul>${results.map((h) => html`<li><p dir="auto"><a href="${link("/session", { around: h.uuid })}#hit">${label(h.text, h.uuid)}</a></p><p class="soft">${title(h)}, ${when(h.ts)}, ${place(h)}${h.matches !== undefined && h.matches > 1 && html`, <a href="${link("/session", { id: h.session_id })}">${h.matches} matches in this session</a>`}</p></li>`)}</ul>`]);
	}
	const lists = project ? (await get<{ work_state: List[] }>(link("/x/context", { project, limit: 1 }))).work_state : [];
	const { sessions } = await get<{ sessions: Session[] }>(link("/x/sessions", { project, tag, since, limit: 50 }));
	return page(tag ? `#${tag}${project ? ` in ${project}` : ""}` : project ?? "Your memory", [form, lists.length > 0 && [html`<h2>Open to-do lists</h2>`, openLists(lists)],
		html`<h2>${sessions.length === 0 ? "No sessions" : "Newest sessions"}</h2>`, sessionList(sessions)]);
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The open to-do lists of every project. */
async function lists(get: Get): Promise<Response> {
	const all = (await get<{ lists: List[] }>("/x/work-state?project=*")).lists;
	return page("Open to-do lists", all.length === 0 ? html`<p>No list is open.</p>` : [...Map.groupBy(all, (l) => l.project ?? "")].map(([project, own]) =>
		html`<h2><a href="${link("/", { project })}">${label(project, "Unnamed project")}</a></h2>${openLists(own)}`));
}

const DAYS = 7;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Midnight here, some days away. A day can have 23 or 25 hours. */
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** What was done on each day: a week that ends with the day `to`, or with today. */
async function days(get: Get, q: URLSearchParams): Promise<Response> {
	const today = shift(new Date(), 0), given = q.get("to")?.match(/^(\d{4})-(\d\d)-(\d\d)$/);
	const asked = given ? new Date(Number(given[1]), Number(given[2]) - 1, Number(given[3])) : today, to = asked < today ? asked : today;
	const project = q.get("project") || undefined, from = shift(to, 1 - DAYS), next = shift(to, DAYS);
	const range = { project, since: from.toISOString(), until: shift(to, 1).toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
	const [data, worked] = await Promise.all([get<{ entries: Entry[]; truncated: boolean }>(link("/x/recap", range)), get<{ seconds: number; pause_minutes: number; days: { day: string; seconds: number }[] }>(link("/x/hours", range))]);
	const time = new Map(worked.days.map((d) => [d.day, d.seconds]));
	const parts = html`<nav aria-label="Other days"><p><a href="${link("/days", { project, to: isoDay(shift(to, -DAYS)) })}">Earlier</a>${to < today && html`<a href="${link("/days", { project, to: next < today ? isoDay(next) : undefined })}">Later</a>`}</p></nav>`;
	const name = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long" });
	return page(`Days from ${isoDay(from)} to ${isoDay(to)}`, [html`<form action="/days">${to < today && html`<input type="hidden" name="to" value="${isoDay(to)}">`}${(await choices(get, q)).project}<button type="submit">Show</button></form>`, parts,
		data.entries.length === 0 ? html`<p>No session in these days.</p>` : html`<p>${length(worked.seconds)} of work. Pauses of more than ${worked.pause_minutes} minutes are not counted.</p>`,
		[...Map.groupBy(data.entries, (e) => e.day)].map(([day, own]) => html`<h2>${name.format(new Date(`${day}T00:00:00Z`))} ${day}</h2>${time.has(day) && html`<p class="soft">${length(time.get(day)!)} of work</p>`}<ul>${own.map((e) => html`<li><p dir="auto"><a href="${link("/session", { id: e.session_id })}">${label(e.first_prompt, e.session_id)}</a></p>
<p class="soft">${hour(e.first_ts)}${hour(e.last_ts) !== hour(e.first_ts) && ` to ${hour(e.last_ts)}`}, ${place(e)}, ${count(e.prompts, "prompt")}</p>${e.last_reply && html`<p dir="auto">${short(e.last_reply, 240)}</p>`}${e.files_changed ? html`<p class="soft">Changed <a href="${link("/files", { session: e.session_id })}">${count(e.files_changed, "file")}</a></p>` : null}</li>`)}</ul>`),
		data.truncated && html`<p>There is more. Choose one project to see less at once.</p>`, data.entries.length > 0 && parts]);
}

/** The files that were changed: in one session, in a project or anywhere. */
async function files(get: Get, q: URLSearchParams): Promise<Response> {
	const id = q.get("session") || undefined, project = id ? undefined : q.get("project") || undefined, since = !id && q.get("since") ? dayStart(q.get("since")!) : undefined;
	const data = await get<{ total: number; truncated: boolean; files: Changed[] }>(link("/x/files", { session: id, project, since, limit: 100 }));
	const { project: projects, since: times } = await choices(get, q);
	return page("Changed files", [id ? html`<p><a href="${link("/session", { id })}">Back to the session</a></p>` : html`<form action="/files">${projects}${times}<button type="submit">Show</button></form>`,
		html`<h2>${data.total === 0 ? "No file was changed" : data.total > data.files.length ? `The latest ${data.files.length} of ${data.total} files` : count(data.total, "file")}</h2>
<ul>${data.files.map((f) => html`<li><p><a href="${link("/file", { path: f.path, project: f.project })}">${label(f.path, "unnamed")}</a></p><p class="soft">${when(f.last_ts)}, ${f.project}, ${count(f.changes, "change")}${!id && ` in ${count(f.sessions, "session")}`}</p></li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 5,000 changes were counted.</p>`]);
}

/** The shell commands that the AI tools ran: in one session, in a project or anywhere. */
async function commands(get: Get, q: URLSearchParams): Promise<Response> {
	const id = q.get("session") || undefined, project = id ? undefined : q.get("project") || undefined, since = !id && q.get("since") ? dayStart(q.get("since")!) : undefined;
	const words = q.get("q")?.trim() || undefined, often = q.get("sort") === "often";
	const [data, { option, project: projects, since: times }] = await Promise.all([get<{ total: number; truncated: boolean; commands: Ran[] }>(link("/x/commands", { query: words, session: id, project, since, sort: often ? "often" : undefined, limit: 100 })), choices(get, q)]);
	return page("Commands", [id && html`<p><a href="${link("/session", { id })}">Back to the session</a></p>`,
		html`<form action="/commands" role="search">${id && html`<input type="hidden" name="session" value="${id}">`}<div class="words"><label for="q">Words in the command</label><input id="q" name="q" type="search" value="${words}"></div>${!id && [projects, times]}
<div><label for="sort">First</label><select id="sort" name="sort">${option("", "The latest", "sort")}${option("often", "The most often run", "sort")}</select></div><button type="submit">Show</button></form>`,
		html`<h2>${data.total === 0 ? "No command was run" : data.total > data.commands.length ? `${often ? "The most often run" : "The latest"} ${data.commands.length} of ${data.total} commands` : count(data.total, "command")}</h2>
<ul>${data.commands.map((c) => html`<li><pre>\n${c.command}</pre><p class="soft">${count(c.runs, "run")}${!id && ` in ${count(c.sessions, "session")}`}, ${c.project}. <a href="${link("/session", { around: c.event })}#hit">Last run on ${when(c.last_ts)}</a>, on ${c.machine}</p></li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 5,000 runs were counted.</p>`]);
}

/** The blocks of code that the AI tools gave in their replies: in one session, in a project or anywhere. */
async function code(get: Get, q: URLSearchParams): Promise<Response> {
	const id = q.get("session") || undefined, project = id ? undefined : q.get("project") || undefined, since = !id && q.get("since") ? dayStart(q.get("since")!) : undefined;
	const words = q.get("q")?.trim() || undefined, language = q.get("language")?.trim() || undefined;
	const [data, { project: projects, since: times }] = await Promise.all([get<{ total: number; truncated: boolean; blocks: Block[] }>(link("/x/code", { query: words, language, session: id, project, since, limit: 50 })), choices(get, q)]);
	return page("Code", [id && html`<p><a href="${link("/session", { id })}">Back to the session</a></p>`,
		html`<form action="/code" role="search">${id && html`<input type="hidden" name="session" value="${id}">`}<div class="words"><label for="q">Words in the code</label><input id="q" name="q" type="search" value="${words}"></div>
<div><label for="language">Language</label><input id="language" name="language" size="10" value="${language}"></div>${!id && [projects, times]}<button type="submit">Show</button></form>`,
		html`<h2>${data.total === 0 ? "No code was given" : data.total > data.blocks.length ? `The latest ${data.blocks.length} of ${data.total} blocks` : count(data.total, "block")}</h2>
<ul>${data.blocks.map((b) => html`<li><p class="soft">${b.language ?? "text"}, ${b.project}. <a href="${link("/session", { around: b.event })}#hit">Given on ${when(b.last_ts)}</a>, on ${b.machine}${b.times > 1 && `, ${b.times} times in all`}</p><pre>\n${b.code}</pre></li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 5,000 replies with code were read.</p>`]);
}

/** The web addresses in the memory: of one session, of a project or of all. */
async function links(get: Get, q: URLSearchParams): Promise<Response> {
	const id = q.get("session") || undefined, project = id ? undefined : q.get("project") || undefined, since = !id && q.get("since") ? dayStart(q.get("since")!) : undefined, words = q.get("q")?.trim() || undefined;
	const [data, { project: projects, since: times }] = await Promise.all([get<{ total: number; truncated: boolean; links: Link[] }>(link("/x/links", { query: words, session: id, project, since, limit: 100 })), choices(get, q)]);
	return page("Web addresses", [id && html`<p><a href="${link("/session", { id })}">Back to the session</a></p>`,
		html`<form action="/links" role="search">${id && html`<input type="hidden" name="session" value="${id}">`}<div class="words"><label for="q">Words in the address</label><input id="q" name="q" type="search" value="${words}"></div>${!id && [projects, times]}<button type="submit">Show</button></form>`,
		html`<h2>${data.total === 0 ? "No web address is stored" : data.total > data.links.length ? `The latest ${data.links.length} of ${data.total} addresses` : `${data.total} ${data.total === 1 ? "address" : "addresses"}`}</h2>
<ul>${data.links.map((l) => html`<li><p>${/^https?:\/\//i.test(l.url) ? html`<a href="${l.url}" rel="noopener noreferrer">${label(l.url, "address")}</a>` : label(l.url, "address")}</p><p class="soft">${l.project}, ${count(l.times, "time")}. <a href="${link("/session", { around: l.event })}#hit">Last there on ${when(l.last_ts)}</a></p></li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 5,000 texts with an address were read.</p>`]);
}

/** What is pinned, and the notes of your own: of a project or of all. */
async function notes(get: Get, q: URLSearchParams): Promise<Response> {
	const project = q.get("project") || undefined, words = q.get("q")?.trim() || undefined;
	const [{ pinned }, found, { project: projects }] = await Promise.all([words ? { pinned: [] } : get<{ pinned: Pinned[] }>(link("/x/pins", { project })),
		words ? get<{ results: Note[] }>("/x/search", { query: words, project, client: "note", kind: "prompt", limit: 50 }).then((d) => d.results) : get<{ events: Note[] }>(link("/x/events", { project, client: "note", kind: "prompt", limit: 50 })).then((d) => d.events.toReversed()), choices(get, q)]);
	return page("Notes and pins", [html`<form action="/notes" role="search"><div class="words"><label for="q">Words in the note</label><input id="q" name="q" type="search" value="${words}"></div>${projects}<button type="submit">Show</button></form>`,
		pinned.length > 0 && html`<h2>Pinned, so every new session of the project sees it</h2>
<ul>${pinned.map((s) => html`<li><p dir="auto"><a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a></p><p class="soft">${when(s.last_ts)}, ${place(s)}${s.until && html`, pinned until ${when(s.until)}`}</p></li>`)}</ul>`,
		html`<h2>${found.length === 0 ? "No note" : found.length === 50 ? "The newest 50 notes" : count(found.length, "note")}</h2>
<ul>${found.map((n) => html`<li><p class="soft"><a href="${link("/session", { id: n.session_id })}">Note of ${when(n.ts)}</a>, ${n.project}, on ${n.machine}</p><pre class="said" dir="auto">\n${n.text}</pre></li>`)}</ul>`]);
}

/** What was asked more than once. */
async function prompts(get: Get, q: URLSearchParams): Promise<Response> {
	const project = q.get("project") || undefined, since = q.get("since") ? dayStart(q.get("since")!) : undefined, words = q.get("q")?.trim() || undefined;
	const [data, { project: projects, since: times }] = await Promise.all([get<{ total: number; prompts: Asked[] }>(link("/x/prompts", { query: words, project, since, limit: 50 })), choices(get, q)]);
	return page("Repeated prompts", [html`<form action="/prompts" role="search"><div class="words"><label for="q">Words in the prompt</label><input id="q" name="q" type="search" value="${words}"></div>${projects}${times}<button type="submit">Show</button></form>`,
		html`<h2>${data.total === 0 ? "Nothing was asked more than once" : data.total > data.prompts.length ? `The ${data.prompts.length} most often asked of ${data.total} prompts` : count(data.total, "prompt")}</h2>
<ul>${data.prompts.map((p) => html`<li><pre class="said" dir="auto">\n${p.prompt}</pre><p class="soft">${count(p.times, "time")} in ${count(p.sessions, "session")}${p.projects > 1 && ` of ${p.projects} projects`}. <a href="${link("/session", { around: p.event })}#hit">Last asked on ${when(p.last_ts)}</a>, ${p.project}, on ${p.machine}</p></li>`)}</ul>`]);
}

/** Past work about a subject as one text, to copy into an AI chat on the web. */
async function summary(config: ClientConfig, get: Get, q: URLSearchParams): Promise<Response> {
	const words = q.get("q")?.trim() ?? "", project = q.get("project") || undefined, since = q.get("since") ? dayStart(q.get("since")!) : undefined, { project: projects, since: times } = await choices(get, q);
	const form = html`<form action="/brief" role="search"><div class="words"><label for="q">What is it about?</label><input id="q" name="q" type="search" required value="${words}"></div>${projects}${times}<button type="submit">Put together</button></form>`;
	if (!words) return page("Text for an AI chat", [html`<p>Collects past work about a subject as one text, for an AI chat that cannot read this memory.</p>`, form]);
	try {
		const { data } = await brief(config, [words], { project, since }, 5);
		return page("Text for an AI chat", [form, html`<h2><label for="text">${count(data.sessions.length, "session")} about ${words}</label></h2><p>Click into the text, select all of it and copy it. Read it before you paste it: it leaves your machine then.</p>
<textarea id="text" readonly rows="20" dir="auto">\n${data.text}</textarea><h2>Where it comes from</h2><ul>${data.sessions.map((s) => html`<li><p dir="auto"><a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a></p><p class="soft">${when(s.last_ts)}, ${place(s)}</p></li>`)}</ul>`]);
	} catch (error) {
		if (error instanceof InputError) return page("Text for an AI chat", [form, html`<h2>Nothing found</h2><p>Try fewer or other words${project && ", or every project"}.</p>`]);
		throw error;
	}
}

const PERIODS = [["this-week", "This week"], ["last-week", "Last week"], ["this-month", "This month"], ["last-month", "Last month"], ["this-year", "This year"], ["last-year", "Last year"]] as const;

/** The work of a time for a client or a colleague, to read here or to save as a file. */
async function sumUp(config: ClientConfig, get: Get, given: URLSearchParams, prices?: string): Promise<Response> {
	const q = new URLSearchParams({ during: "this-week", ...Object.fromEntries(given) }), project = q.get("project") || undefined, tag = q.get("tag") || undefined, as = q.get("as"), rate = q.get("rate")?.trim() || undefined, tokens = q.get("tokens") === "true" || undefined, cost = prices !== undefined && q.get("cost") === "true" || undefined;
	const range = periodAt(q.get("during")!) ?? periodAt("this-week")!;
	let price: number | undefined, wrong = false;
	try { price = rate === undefined ? undefined : rateOf(rate); } catch { wrong = true; }
	const filter = { project, tag, ...range, rate: price, tokens, prices: cost && prices };
	if (!wrong && (as === "html" || as === "md")) {
		const { data, text } = await report(config, filter, as === "html");
		return download(text, as, `report-${data.from}-${data.to}`);
	}
	const [{ option, project: projects }, { tags }] = await Promise.all([choices(get, q), get<{ tags: { tag: string }[] }>("/x/tags")]), ticked = (on?: boolean) => new Safe(on ? " checked" : "");
	const form = html`<form action="/report">${projects}<div><label for="during">Time</label><select id="during" name="during">${PERIODS.map(([v, t]) => option(v, t, "during"))}</select></div>
${tags.length > 0 && html`<div><label for="tag">Tag</label><select id="tag" name="tag"><option value="">Any or none</option>${tags.map((t) => option(t.tag, t.tag, "tag"))}</select></div>`}
<div><label for="rate">Price of an hour, if any</label><input id="rate" name="rate" inputmode="decimal" size="8" value="${rate}"></div>
<div><label><input type="checkbox" name="tokens" value="true"${ticked(tokens)}> With tokens</label></div>${prices !== undefined && html`
<div><label><input type="checkbox" name="cost" value="true"${ticked(cost)}> With what the AI models cost</label></div>`}<button type="submit">Show</button></form>`;
	if (wrong) return page("Report", [form, html`<h2>That is no price</h2><p>Write an amount for an hour, such as 90 or 90.50.</p>`], 400);
	const { data, ids } = await report(config, filter), save = (as: string) => link("/report", { project, tag, during: q.get("during")!, rate, tokens: tokens && "true", cost: cost && "true", as });
	const part = (title: string, items: Part[]) => items.length > 0 && html`<h3>${title}</h3><ul>${items.map((i) => html`<li dir="auto">${i}</li>`)}</ul>`;
	return page("Report", [form, html`<h2>Work from ${data.from} to ${data.to}</h2>`, data.projects.length === 0 ? html`<p>No work is stored in that time.</p>`
		: [html`<p>${totals(data)}</p>${data.tokens && html`<p>${usedLine(data.tokens)}.</p>`}<p><a href="${save("html")}">Save as a web page</a>, to print or to send, or <a href="${save("md")}">save as Markdown</a>. Read it before you send it: it has your own words.</p>`,
			data.projects.map((p) => html`<h2 dir="auto">${p.project || "Unnamed project"}${p.seconds > 0 && `, ${time(p.seconds, data.rate)}`}</h2>${p.tokens && html`<p class="soft">${usedLine(p.tokens)}</p>`}${part("Finished", p.finished.map((i) => `${short(i.task, 160)} (${i.day})`))}${
				part("Worked on", p.sessions.map((s, i) => html`<a href="${link("/session", { id: ids.get(p.project)![i] })}">${label(s.title, "Session")}</a> (${during(s.days)})`))}${part("Open", p.next.map((i) => `${short(i.task, 160)}${i.note}`))}`),
			data.truncated && html`<p>There is more. Choose a shorter time or one project to see less at once.</p>`]]);
}

const download = (text: string, as: "html" | "md", name: string) =>
	new Response(text, { headers: { ...HEADERS, "Content-Type": `text/${as === "html" ? "html" : "markdown"}; charset=utf-8`, "Content-Disposition": `attachment; filename="${name}.${as}"` } });

/** A whole session as a file to keep: a web page or Markdown. */
async function save(config: ClientConfig, q: URLSearchParams): Promise<Response> {
	const asPage = q.get("as") === "html", { data, text } = await transcript(config, q.get("id") ?? "", undefined, asPage ? webPage : undefined);
	const { session_id, first_ts } = (data as { session: Session }).session, name = `session-${new Date(first_ts).toISOString().slice(0, 10)}-${session_id.replace(/[^\w-]/g, "").slice(0, 8)}`;
	return download(text, asPage ? "html" : "md", name);
}

/** The first cell names the row. With `share`, a bar beside the numbers compares the rows. */
const table = (caption: string, head: string[], rows: Part[][], share?: number[]) => {
	const most = Math.max(1, ...(share ?? []));
	return rows.length > 0 && html`<table><caption>${caption}</caption><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
<tbody>${rows.map(([name, ...cells], i) => html`<tr><th scope="row">${name}${share && html`<meter max="${most}" value="${share[i]}" aria-hidden="true"></meter>`}</th>${cells.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table>`;
};

const tokenRows = <T extends Omit<Sum, "sessions">>(caption: string, name: string, list: T[], title: (x: T) => Part) =>
	table(caption, [name, "New input", "Output", "From cache", "To cache"], list.map((x) => [title(x), rounded(x.input), rounded(x.output), rounded(x.cache_read), rounded(x.cache_write)]), list.map((x) => x.output));

/** How much was done, and what takes the disk space. */
async function numbers(get: Get, q: URLSearchParams, pricesPath?: string): Promise<Response> {
	if (!q.has("since")) q = new URLSearchParams([...q, ["since", "30d"]]);
	const project = q.get("project") || undefined, since = dayStart(q.get("since") || "1970-01-01"), timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const [data, { project: projects, since: times }, used] = await Promise.all([get<Stats>(link("/x/stats", { project, since, timezone })), choices(get, q),
		get<Tokens>(link("/x/tokens", { project, since, timezone })).catch((error) => { if (/ 404: /.test(String(error))) return null; throw error; })]); // null: a memory from before 2.165.0
	const form = html`<form action="/stats">${projects}${times}<button type="submit">Show</button></form>`, n = (x: number) => x.toLocaleString("en"), some = (x: number, word: string) => `${n(x)} ${word}${x === 1 ? "" : "s"}`;
	const rows = (caption: string, name: string, list: Counted[], title: (x: any) => Part) => table(caption, [name, "Sessions", "Events"], list.map((x) => [title(x), n(x.sessions), n(x.events)]), list.map((x) => x.sessions));
	const prices = pricesPath === undefined || used === null ? undefined : await readPrices(pricesPath), cost = prices && costs(used!.models, prices);
	const money = (caption: string, name: string, list: { name: Part; cost: number; without_price?: string[] }[]) =>
		table(caption, [name, "Cost"], list.map((x) => [(x.without_price?.length ?? 0) > 0 ? html`${x.name} <span class="soft">without ${x.without_price!.join(", ")}</span>` : x.name, x.cost.toFixed(2)]), list.map((x) => x.cost));
	return page("Numbers", [form, html`<p>${some(data.totals.sessions, "session")}, ${some(data.totals.prompts, "prompt")} and ${some(data.totals.events, "event")}. <a href="/space">What takes the disk space</a></p>`,
		table(data.day_count > data.days.length ? `The newest ${data.days.length} of ${data.day_count} days with work` : "Days with work", ["Day", "Sessions", "Prompts", "Events"], data.days.map((d) => [html`<a href="${link("/days", { project, to: d.day })}">${d.day}</a>`, n(d.sessions), n(d.prompts), n(d.events)]), data.days.map((d) => d.prompts)),
		rows("Projects", "Project", data.projects, (p) => html`<a href="${link("/", { project: p.project })}">${label(p.project, "Unnamed project")}</a>`), rows("AI tools", "AI tool", data.clients, (c) => c.client), rows("Machines", "Machine", data.machines, (m) => m.machine),
		table("Most used tool calls", ["Tool", "Calls"], data.tools.map((t) => [t.tool, n(t.calls)]), data.tools.map((t) => t.calls)),
		used !== null && used.totals.sessions > 0 && [html`<h2 id="tokens">Tokens</h2><p>${some(used.totals.sessions, "session")} of AI tools that say how many tokens they used: ${n(used.totals.input)} new input, ${n(used.totals.output)} output, ${n(used.totals.cache_read)} read from the cache and ${n(used.totals.cache_write)} written to it.${cost && ` At your prices they cost ${cost.total.toFixed(2)}${cost.without_price.length > 0 ? `, without ${cost.without_price.join(", ")}, as a price is missing` : ""}.`}</p>`,
			cost && money("Cost per model", "Model", cost.models.map((m) => ({ name: m.model, cost: m.cost }))), prices && project === undefined && money("Cost per project", "Project", projectCosts(used.projects, prices).map((p) => ({ ...p, name: label(p.project, "Unnamed project") }))), prices && money("Cost per tag", "Tag", tagCosts(used.tags, prices).map((t) => ({ ...t, name: `#${t.tag}` }))),
			tokenRows("Tokens per model", "Model", used.models, (m) => m.model), tokenRows(used.day_count > used.days.length ? `Tokens on the newest ${used.days.length} of ${used.day_count} days` : "Tokens per day", "Day", used.days, (d) => d.day),
			project === undefined && tokenRows("Tokens per project", "Project", used.projects, (p) => label(p.project, "Unnamed project")), tokenRows("Tokens per tag", "Tag", used.tags ?? [], (t) => html`<a href="${link("/", { tag: t.tag, project })}">#${t.tag}</a>`), tokenRows("Tokens per AI tool", "AI tool", used.clients, (c) => c.client),
			tokenRows("Sessions with most output", "Session", used.sessions ?? [], (s) => html`<a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a>`)]]);
}

async function disk(get: Get): Promise<Response> {
	const data = await get<Space>("/x/space?limit=20"), kinds: Record<string, string> = { prompt: "Prompts", reply: "Replies", tool: "Tool calls" };
	return page("Disk space", [html`<p>The database takes ${size(data.database_bytes)}. The stored texts are ${size(data.text_bytes)} of it. The rest is the index for search and what the database itself needs.</p>`,
		table("Projects", ["Project", "Sessions", "Size"], data.projects.map((p) => [html`<a href="${link("/", { project: p.project })}">${label(p.project, "Unnamed project")}</a>`, p.sessions, size(p.bytes)]), data.projects.map((p) => p.bytes)),
		table("AI tools", ["AI tool", "Sessions", "Size"], data.clients.map((c) => [c.client ?? "unknown", c.sessions, size(c.bytes)]), data.clients.map((c) => c.bytes)),
		table("Kinds of text", ["Kind", "Size"], data.kinds.map((k) => [kinds[k.kind] ?? k.kind, size(k.bytes)]), data.kinds.map((k) => k.bytes)),
		table("Largest sessions", ["Session", "Size"], data.largest.map((s) => [[html`<a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a>`, html`<p class="soft">${when(s.last_ts)}, ${s.project}</p>`], size(s.bytes)]), data.largest.map((s) => s.bytes)),
		html`<p>To make room, run in a terminal: extra-memory delete, extra-memory keep, and then extra-memory compact.</p>`]);
}

/** In which days, weeks or months something came up. */
async function times(config: ClientConfig, get: Get, q: URLSearchParams): Promise<Response> {
	const words = q.get("q")?.trim() ?? "", project = q.get("project") || undefined, { project: projects } = await choices(get, q);
	const form = html`<form action="/when" role="search"><div class="words"><label for="q">What came up?</label><input id="q" name="q" type="search" required value="${words}"></div>${projects}<button type="submit">Show</button></form>`;
	if (!words) return page("When it came up", form);
	const { data } = await cameUp(config, words, { project });
	if (data.matches === 0) return page("When it came up", [form, html`<h2>Nothing found</h2>`]);
	const of = new Map(data.periods.map((p) => [p.start, p])), starts = periodsBetween(data.periods[0]!.start, data.periods.at(-1)!.start, data.unit);
	const end = (text: string, m: { ts: string; session_id: string; project: string }) => html`<li><a href="${link("/session", { id: m.session_id })}">${text} on ${when(m.ts)}</a><p class="soft">${m.project}</p></li>`;
	return page("When it came up", [form, html`<h2>${data.matches} ${data.matches === 1 ? "match" : "matches"} in ${count(data.sessions, "session")}</h2><p><a href="${link("/", { q: words, project })}">Show the matches</a></p><ul>${end("First", data.first)}${end("Last", data.last)}</ul>`,
		table(`Per ${data.unit}`, [data.unit === "week" ? "Week from" : data.unit === "day" ? "Day" : "Month", "Sessions", "Matches"], starts.map((s) => [data.unit === "month" ? s.slice(0, 7) : s, of.get(s)?.sessions ?? 0, of.get(s)?.matches ?? 0]), starts.map((s) => of.get(s)?.sessions ?? 0)),
		data.projects.length > 1 && table("Projects", ["Project", "Sessions", "Matches"], data.projects.map((p) => [html`<a href="${link("/when", { q: words, project: p.project })}">${label(p.project, "Unnamed project")}</a>`, p.sessions, p.matches]), data.projects.map((p) => p.sessions))]);
}

/** Where every project stands. */
async function projects(config: ClientConfig): Promise<Response> {
	const now = new Date(), { data } = await overview(config, 50, now);
	return page("Projects", [html`<h2>${data.total === 0 ? "Nothing is stored yet" : data.total > data.projects.length ? `The latest ${data.projects.length} of ${data.total} projects` : count(data.total, "project")}</h2>
<ul>${data.projects.map((p) => html`<li><p><a href="${link("/", { project: p.project })}">${label(p.project, "Unnamed project")}</a></p><p class="soft">${ago(p.last_ts, now)}, ${count(p.sessions, "session")}${p.open > 0 && `, ${count(p.open, "open item")}${p.overdue > 0 ? ` (${p.overdue} overdue)` : ""}`}</p>
${p.last_session && html`<p dir="auto">Last: <a href="${link("/session", { id: p.last_session.session_id })}">${label(p.last_session.first_prompt, p.last_session.session_id)}</a></p>`}${p.next.map((i) => html`<p dir="auto">${i.status}: ${short(i.task, 300)}${dueNote(i)}</p>`)}</li>`)}</ul>`]);
}

/** Finds the session that wrote a line. */
const lineForm = (path: string, project: string | undefined, line = "") => html`<form action="/why"><input type="hidden" name="path" value="${path}">${project && html`<input type="hidden" name="project" value="${project}">`}<div class="words"><label for="line">Who wrote this line? Paste all of it</label><input id="line" name="line" required value="${line}"></div><button type="submit">Find</button></form>`;

/** The sessions that changed or named one file. */
async function file(get: Get, q: URLSearchParams): Promise<Response> {
	const path = q.get("path") ?? "", project = q.get("project") || undefined;
	const data = await get<{ truncated: boolean; sessions: Found[] }>(link("/x/file", { path, project, limit: 100 }));
	return page(label(path, "File"), [html`<p class="soft">${project ? `Project ${project}` : "Every project"}</p>${data.sessions.some((s) => s.changes > 0) && html`<p><a href="${link("/text", { path, project })}">The text of the file, as the AI tools left it</a></p>${lineForm(path, project)}`}<h2>${data.sessions.length === 0 ? "No session changed or named it" : data.sessions.length === 100 ? "The latest 100 sessions" : count(data.sessions.length, "session")}</h2>
<ul>${data.sessions.map((s) => html`<li><p dir="auto"><a href="${link("/session", { around: s.event })}#hit">${label(s.first_prompt, s.session_id)}</a></p><p class="soft">${s.changes > 0 ? `Changed it ${count(s.changes, "time")}` : `Named it in ${count(s.calls, "call")}`}, ${when(s.last_ts)}, ${place(s)}</p>${s.changes > 0 && html`<p><a href="${link("/changes", { id: s.session_id, path })}">What changed on ${when(s.last_ts)}</a></p>`}</li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 2,000 calls that name this file were counted.</p>`]);
}

/** The text of one file, put together from its stored changes. */
async function text(config: ClientConfig, q: URLSearchParams): Promise<Response> {
	const path = q.get("path") ?? "", project = q.get("project") || undefined, back = html`<p><a href="${link("/file", { path, project })}">Back to its history</a></p>`;
	try {
		const { data, notes } = await recover(config, path, { project }, path);
		return page(`Text of ${label(path, "a file")}`, [back, notes.map((n) => html`<p class="soft">${n}</p>`), html`<pre>\n${data.text}</pre>`]);
	} catch (error) {
		if (error instanceof InputError) return page(`No text of ${label(path, "a file")}`, [back, html`<p>${error.message.split("\n")[0]}</p>`], 404);
		throw error;
	}
}

/** The session that wrote a line of a file, with what was asked there and what the AI answered. */
async function writer(config: ClientConfig, q: URLSearchParams): Promise<Response> {
	const path = q.get("path") ?? "", project = q.get("project") || undefined, line = (q.get("line") ?? "").trim();
	const top = [html`<p><a href="${link("/file", { path, project })}">Back to its history</a></p>`, lineForm(path, project, line)], name = `A line of ${label(path, "a file")}`;
	if (!/[\p{L}\p{N}]/u.test(line)) return page(name, [top, html`<p>Give a line with words in it.</p>`], 400);
	const { data: { change, prompt, reply } } = await why(config, path, line, { project }, path);
	if (!change) return page(name, [top, html`<h2>No stored change added this line</h2><p>It may be older than the memory, written by hand, or lie beyond the part of a long change that is stored.</p>`]);
	const said = (heading: string, e: { event: string; text: string } | null) => e && html`<h2><a href="${link("/session", { around: e.event })}#hit">${heading}</a></h2><pre class="said" dir="auto">\n${e.text.length > 3000 ? `${e.text.slice(0, 3000)}…` : e.text}</pre>`;
	return page(name, [top, html`<p><a href="${link("/session", { around: change.event })}#hit">Written on ${when(change.ts)}</a></p><p class="soft">${place(change)}</p>`, said("Asked", prompt), said("Answered", reply)]);
}

const CHANGES = 100;
/** A diff. The signs at the start of the lines say the same as the colours. */
const diff = (text: string) => html`<pre>${text.split("\n").map((l) => (l[0] === "+" ? html`<span class="add">${l}</span>` : l[0] === "-" ? html`<span class="del">${l}</span>` : `${l}\n`))}</pre>`;

/** What a session changed in the files, or in one of them. */
async function changes(config: ClientConfig, q: URLSearchParams): Promise<Response> {
	const path = q.get("path") || undefined, { data } = await sessionChanges(config, q.get("id") ?? "", []), wanted = path === undefined ? () => true : isFile(path);
	const all = data.changes.filter((c) => wanted(c.path)), from = Math.max(0, Math.floor(Number(q.get("offset")) || 0)), some = all.slice(from, from + CHANGES);
	const at = (offset: number) => link("/changes", { id: data.session_id, path, offset: offset || undefined });
	const pages = all.length > CHANGES && html`<nav aria-label="Parts of the changes"><p>${some.length > 0 && `${from + 1} to ${from + some.length} of ${all.length}. `}${from > 0 && html`<a href="${at(Math.max(0, from - CHANGES))}">Earlier</a>`}${from + CHANGES < all.length && html`<a href="${at(from + CHANGES)}">Later</a>`}</p></nav>`;
	return page(path === undefined ? "Changes of a session" : `Changes in ${label(path, "a file")}`, [html`<p><a href="${link("/session", { id: data.session_id })}">Back to the session</a>${path !== undefined && html` <a href="${link("/changes", { id: data.session_id })}">All changes of the session</a>`}</p>
<p class="soft">${all.length === 0 ? "No edit tool changed a file here." : `${count(all.length, "change")} in ${count(new Set(all.map((c) => c.path)).size, "file")}, project ${data.project}`}</p>`, pages,
	some.map((c) => html`<section><h2><a href="${link("/session", { around: c.event })}#hit">${label(c.path, "unnamed")}</a></h2><p class="soft">${when(c.ts)}</p>${c.diff && diff(c.diff)}${c.cut && html`<p class="soft">The rest was not stored.</p>`}</section>`), pages]);
}

/** The other sessions that changed the same files as this one. */
async function related(get: Get, q: URLSearchParams): Promise<Response> {
	const data = await get<{ session: string; project: string; files_changed: number; total: number; truncated: boolean; sessions: Related[] }>(link("/x/related", { id: q.get("id") ?? "", limit: 50 }));
	return page("Related sessions", [html`<p><a href="${link("/session", { id: data.session })}">Back to the session</a></p>
<h2>${data.files_changed === 0 ? "This session changed no file, so there is nothing to compare" : data.total === 0 ? `No other session of ${data.project} changed the same files` : data.total > data.sessions.length ? `The closest ${data.sessions.length} of ${data.total} sessions` : count(data.total, "session")}</h2>
<ul>${data.sessions.map((s) => html`<li><p dir="auto"><a href="${link("/session", { id: s.session_id })}">${label(s.first_prompt, s.session_id)}</a></p><p class="soft">${when(s.last_ts)}, ${place({ ...s, project: data.project })}</p>
<p>${count(s.files_shared, "file")} in common: ${s.files.map((path, i) => html`${i > 0 && ", "}<a href="${link("/file", { path, project: data.project })}">${label(path, "unnamed")}</a>`)}${s.files_shared > s.files.length && ` and ${s.files_shared - s.files.length} more`}</p></li>`)}</ul>`,
		data.truncated && html`<p>Only the newest 5,000 changes of the project were compared.</p>`]);
}

const title = (e: Event) => (e.kind === "tool" ? `Tool: ${e.tool ?? "unknown"}` : e.kind === "prompt" ? "Prompt" : "Reply");

async function session(get: Get, q: URLSearchParams, pricesPath: string): Promise<Response> {
	const around = q.get("around") || undefined, id = q.get("id") || undefined, kind = KINDS.includes(q.get("kind") ?? "") ? q.get("kind")! : undefined;
	const data = await get<{ session: Session; total: number; offset: number; next_offset: number | null; events: Event[] }>(
		link("/x/session", { id: around ? undefined : id, around, kind: around ? undefined : kind, full: "true", limit: around ? 21 : PAGE, offset: around ? undefined : q.get("offset") || undefined }));
	const s = data.session, go = resumeCommand(s), at = (offset: number) => link("/session", { id: s.session_id, kind, offset: offset || undefined });
	const pages = html`<nav aria-label="Parts of this session"><p>${data.events.length > 0 && `${data.offset + 1} to ${data.offset + data.events.length} of ${data.total}. `}${data.offset > 0 && html`<a href="${at(Math.max(0, data.offset - PAGE))}">Earlier</a>`}${data.next_offset !== null && html`<a href="${at(data.next_offset)}">Later</a>`}</p></nav>`;
	const { work, tags: here } = withoutTags(data.events), tags = s.tags ?? here.map((t) => t.slice(1)), cost = s.tokens ? costLine(s.tokens.per_model, await savedPrices(pricesPath)) : null;
	return page(label(s.first_prompt, s.session_id), [html`<p class="soft">${place(s)}, ${when(s.first_ts)} to ${when(s.last_ts)}</p>${tags.length > 0 && html`<p class="soft">Tags: ${tags.map((t, i) => html`${i > 0 && ", "}<a href="${link("/", { tag: t })}">#${t}</a>`)}</p>`}<p class="soft">Session ${s.session_id}</p>${s.tokens && html`<p class="soft">Tokens: ${tokenLine(s.tokens)}</p>`}${cost !== null && html`<p class="soft">Cost: ${cost}</p>`}
<nav aria-label="What to show"><p>${[["", "Everything"], ["prompt", "Prompts"], ["reply", "Replies"], ["tool", "Tool calls"]].map(([k, t]) => html`<a href="${link("/session", { id: s.session_id, kind: k })}"${new Safe(!around && (kind ?? "") === k ? ' aria-current="page"' : "")}>${t}</a>`)}</p></nav><p><a href="${link("/files", { session: s.session_id })}">Files changed in this session</a>, <a href="${link("/changes", { id: s.session_id })}">what changed in them</a>, <a href="${link("/commands", { session: s.session_id })}">commands run in it</a>, <a href="${link("/code", { session: s.session_id })}">code given in it</a>, <a href="${link("/links", { session: s.session_id })}">web addresses in it</a>, <a href="${link("/related", { id: s.session_id })}">related sessions</a></p><p>Save the whole session as <a href="${link("/save", { id: s.session_id, as: "html" })}">a web page</a> or <a href="${link("/save", { id: s.session_id, as: "md" })}">Markdown</a></p>${go && html`<p class="soft">Go on with it in a terminal on ${s.machine}:</p><pre>\n${go}</pre>`}`, pages,
	work.map((e) => html`<section${new Safe(e.uuid === around ? ' id="hit" class="hit"' : "")}><h2>${title(e)}</h2><p class="soft">${when(e.ts)}</p><pre dir="auto"${new Safe(e.kind === "tool" ? "" : ' class="said"')}>${e.text}</pre></section>`), pages]);
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const secret = () => randomBytes(24).toString("hex");

/** Starts the server. The key in `url` works once: it can be seen in the list of running programs. After that a cookie counts. */
export function startBrowse(config: ClientConfig, port = 0, prices = SAVED_PRICES): { url: string; stop: () => Promise<void> } {
	const key = secret(), cookie = secret(), saved = () => (existsSync(prices) ? prices : undefined);
	let opened = false;
	const get: Get = (path, body) => api(config, path, { body, timeoutMs: TIMEOUT_MS });
	const server = Bun.serve({ hostname: "127.0.0.1", port, async fetch(request, server): Promise<Response> {
		const url = new URL(request.url), name = `extra-memory-${server.port}`;
		// Another site can point its own name at this address. Such a request carries that name.
		if (![`127.0.0.1:${server.port}`, `localhost:${server.port}`].includes(request.headers.get("host") ?? "")) return page("Not allowed", "Open the address that the command printed.", 403);
		if (request.method !== "GET") return page("Not allowed", "These pages only read.", 405);
		if (url.pathname === "/" && !opened && same(url.searchParams.get("key") ?? "", key)) {
			opened = true;
			return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": `${name}=${cookie}; HttpOnly; SameSite=Lax; Path=/`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
		}
		const sent = (request.headers.get("cookie") ?? "").split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
		if (!same(sent, cookie)) return page("Not allowed", "This address works once, in one browser. To open another one, run extra-memory browse again.", 403);
		// Otherwise Bun hangs up after 10 seconds. The questions to the memory end after TIMEOUT_MS.
		server.timeout(request, 0);
		try {
			if (url.pathname === "/") return await home(get, url.searchParams);
			if (url.pathname === "/session") return await session(get, url.searchParams, prices);
			if (url.pathname === "/changes") return await changes(config, url.searchParams);
			if (url.pathname === "/days") return await days(get, url.searchParams);
			if (url.pathname === "/report") return await sumUp(config, get, url.searchParams, saved());
			if (url.pathname === "/lists") return await lists(get);
			if (url.pathname === "/files") return await files(get, url.searchParams);
			if (url.pathname === "/file") return await file(get, url.searchParams);
			if (url.pathname === "/commands") return await commands(get, url.searchParams);
			if (url.pathname === "/related") return await related(get, url.searchParams);
			if (url.pathname === "/code") return await code(get, url.searchParams);
			if (url.pathname === "/links") return await links(get, url.searchParams);
			if (url.pathname === "/stats") return await numbers(get, url.searchParams, saved());
			if (url.pathname === "/space") return await disk(get);
			if (url.pathname === "/when") return await times(config, get, url.searchParams);
			if (url.pathname === "/brief") return await summary(config, get, url.searchParams);
			if (url.pathname === "/save") return await save(config, url.searchParams);
			if (url.pathname === "/notes") return await notes(get, url.searchParams);
			if (url.pathname === "/prompts") return await prompts(get, url.searchParams);
			if (url.pathname === "/projects") return await projects(config);
			if (url.pathname === "/why") return await writer(config, url.searchParams);
			if (url.pathname === "/text") return await text(config, url.searchParams);
			return page("Not found", "There is no such page.", 404);
		} catch (error) {
			if (error instanceof UsageError) return page("That does not work", `${error.message}.`, 400);
			const answer = String((error as Error).message).match(/^\/\S* (400|404): (?:.*"error":"(.*?)")?/);
			return answer ? page("Not found", `The memory answered: ${answer[2] ?? "not found"}.`, Number(answer[1])) : page("The memory does not answer", "Check it with: extra-memory doctor", 502);
		}
	} });
	return { url: `http://127.0.0.1:${server.port}/?key=${key}`, stop: () => server.stop(true) };
}

/** Runs until Ctrl-C. */
export async function browse(config: ClientConfig, open: boolean, port?: number): Promise<{ data: unknown; text: string }> {
	await api(config, "/x/projects", { timeoutMs: TIMEOUT_MS }); // says at once when the memory cannot be reached
	const { url, stop } = startBrowse(config, port);
	const stopped = new Promise<void>((resolve) => { for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve()); });
	warn(`Your memory is open at ${url}\nThe address works once, on this machine. Stop with Ctrl-C.`);
	if (open) {
		try { Bun.spawn([process.platform === "darwin" ? "open" : "xdg-open", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref(); } catch { /* no browser here: the address is printed */ }
	}
	await stopped;
	await stop();
	return { data: { ok: true }, text: "Stopped." };
}
