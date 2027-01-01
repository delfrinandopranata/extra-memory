/**
 * extra-memory API (no AI anywhere).
 * Events come from the session files and hooks of AI tools (client/); work_state is the agents' to-do lists.
 * All routes need `Authorization: Bearer <XM_TOKEN>`.
 */
import { createHash } from "node:crypto";
import type { Db, Query } from "./db";
import { countsOf, countTokens, sessionTokens, storeTokens, TOKENS_SCHEMA } from "./tokens";
import { webAddresses } from "./link";
import { SHELL_TOOLS, shellCommand } from "./command";
import { type IngestEvent, validEvent } from "./event";
import { codeBlocks, languageOf } from "./code";
import { cleanPath, EDIT_TOOLS, editedPaths, editPattern, pathInProject } from "./file";
import { isAutomatic, isPrivate, privateFolder, projectFolder, projectOf } from "./project";
import { redact, textRemover } from "./redact";
import { comesBack, dayIn, stepOf } from "./repeat";
import { allowed, canRespell, closest } from "./spelling";
import { exportPage, importRows, PARTS, type Part } from "./transfer";

export const XM_SCHEMA = `
CREATE SCHEMA IF NOT EXISTS xm;
CREATE TABLE IF NOT EXISTS xm.events (
  uuid TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('prompt', 'reply', 'tool')),
  tool TEXT,
  text TEXT NOT NULL,
  project TEXT NOT NULL,
  cwd TEXT,
  machine TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_project_ts ON xm.events (project, ts DESC);
CREATE INDEX IF NOT EXISTS events_ts ON xm.events (ts DESC);
CREATE INDEX IF NOT EXISTS events_machine_ts ON xm.events (machine, ts DESC);
CREATE INDEX IF NOT EXISTS events_session_ts ON xm.events (session_id, ts);
CREATE TABLE IF NOT EXISTS xm.sessions (
  session_id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  cwd TEXT,
  machine TEXT NOT NULL,
  first_ts TIMESTAMPTZ NOT NULL,
  last_ts TIMESTAMPTZ NOT NULL,
  first_prompt TEXT,
  last_reply TEXT,
  last_reply_ts TIMESTAMPTZ,
  events INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_project_last ON xm.sessions (project, last_ts DESC);
CREATE TABLE IF NOT EXISTS xm.work_state (
  id BIGSERIAL PRIMARY KEY,
  project TEXT NOT NULL,
  list_name TEXT NOT NULL,
  fields JSONB NOT NULL,
  machine TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS work_state_project_list ON xm.work_state (project, list_name, id);
-- Deleted sessions stay deleted: their transcripts may still exist and be ingested again.
CREATE TABLE IF NOT EXISTS xm.deleted_sessions (
  session_id TEXT PRIMARY KEY,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS xm.settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
-- Several Claude accounts share one memory; account only labels who did what.
ALTER TABLE xm.events ADD COLUMN IF NOT EXISTS account TEXT;
ALTER TABLE xm.sessions ADD COLUMN IF NOT EXISTS account TEXT;
ALTER TABLE xm.work_state ADD COLUMN IF NOT EXISTS account TEXT;
-- The AI tool that ran the session. Rows from before 2.0.0 have none.
ALTER TABLE xm.events ADD COLUMN IF NOT EXISTS client TEXT;
CREATE INDEX IF NOT EXISTS events_client_ts ON xm.events (lower(client), ts DESC);
ALTER TABLE xm.sessions ADD COLUMN IF NOT EXISTS client TEXT;
-- Someone put the session in its project, so what it still does goes there too, whatever its folder says.
ALTER TABLE xm.sessions ADD COLUMN IF NOT EXISTS moved BOOLEAN NOT NULL DEFAULT false;
-- A name that someone gave the session: a copy of the text of its event "title:...", which exports, searches and redacts like any other.
ALTER TABLE xm.sessions ADD COLUMN IF NOT EXISTS title TEXT;
-- Tags are only events, "tag:...", found through this index.
CREATE INDEX IF NOT EXISTS events_tag ON xm.events (session_id, text) WHERE tool = 'session_tag';
-- Few texts hold a web address or code. Without these, a list of them reads the whole table.
CREATE INDEX IF NOT EXISTS events_link ON xm.events (ts DESC) WHERE strpos(text, '://') > 0;
CREATE INDEX IF NOT EXISTS events_code ON xm.events (ts DESC) WHERE kind = 'reply' AND strpos(text, '\`\`\`') > 0;
`;

/**
 * The full-text column, versioned by its comment so a change to the expression rebuilds it exactly once.
 * Postgres indexes "/a/client/ingest.ts:42" as one token, so text holding a path or file:line is indexed a second time
 * with those separators as spaces: any part of a path then matches. toWebQuery() splits queries the same way.
 */
const FTS_VERSION = "v2";
const FTS_COLUMN = String.raw`tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(tool, '') || ' ' || left(text, 100000)
	|| CASE WHEN text ~ '[/\\]|\w:\d' THEN ' ' || translate(left(text, 100000), '/\:', '   ') ELSE '' END)) STORED`;

/** Creates or upgrades the xm schema. Rebuilding the full-text column rewrites xm.events once (minutes on a large table). */
export async function migrateXm(sql: Db, log: (message: string) => void = console.log): Promise<void> {
	await sql.unsafe(XM_SCHEMA + TOKENS_SCHEMA);
	await sql.begin(async (tx) => {
		const [row] = await tx`SELECT col_description(attrelid, attnum) AS version FROM pg_attribute
			WHERE attrelid = 'xm.events'::regclass AND attname = 'fts' AND NOT attisdropped`;
		if (row?.version === FTS_VERSION) return;
		log(`xm: building full-text column ${FTS_VERSION}`);
		// Dropping the column also drops its index. All in one transaction: a crash leaves the old column in place.
		await tx.unsafe(`ALTER TABLE xm.events DROP COLUMN IF EXISTS fts, ADD COLUMN fts ${FTS_COLUMN};
			CREATE INDEX events_fts ON xm.events USING GIN (fts);
			COMMENT ON COLUMN xm.events.fts IS '${FTS_VERSION}';`);
	});
}

const MAX_BATCH = 2000;
/** Advisory lock key ("xm" in ASCII). */
const DELETE_LOCK = 0x786d;
const EVENT_COLUMNS = ["uuid", "session_id", "ts", "kind", "tool", "text", "project", "cwd", "machine", "account", "client"] as const;
const json = (status: number, body: unknown) => Response.json(body, { status });
/** Postgres JSON cannot hold NUL or a lone surrogate (half an emoji): one such string would fail the whole write. */
const clean = (v: unknown) => (typeof v === "string" ? v.replaceAll("\u0000", "").toWellFormed() : v ?? null);
const clampLimit = (raw: unknown, fallback: number, max: number) =>
	Math.min(max, Math.max(1, Number.parseInt(String(raw ?? fallback), 10) || fallback));

const NAME_TOOL = "session_name", MAX_NAME = 200;
/** The events of a name and of a tag say something about the session. They are no work in it. */
const ABOUT = JSON.stringify([NAME_TOOL, "session_tag"]);

async function ingest(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const events = body.events as IngestEvent[] | undefined;
	if (!Array.isArray(events) || events.length > MAX_BATCH || !events.every(validEvent)) {
		return json(400, { error: `events must be an array of at most ${MAX_BATCH} valid events` });
	}
	if (events.length === 0) return json(200, { inserted: 0 });
	// What ran in a private folder is not stored, whichever machine or tool sends it. `cwd` says where a note without a folder was made.
	const hidden = await privateFolders(sql), from = optional(body.cwd, "cwd");
	const open = isPrivate(from, hidden) ? [] : events.filter((e) => !isPrivate(e.cwd, hidden));
	if (open.length === 0) return json(200, { inserted: 0, private: events.length });
	const rows = open.map((e) => Object.fromEntries(EVENT_COLUMNS.map((k) => [k, k === "text" ? redact(clean(e.text) as string) : clean(e[k])]))) as Record<(typeof EVENT_COLUMNS)[number], string | null>[];
	const folders = await projectFolders(sql);
	if (folders.length > 0) {
		for (const row of rows) if (row.cwd && isAutomatic(row.project!, row.cwd)) row.project = projectOf(row.cwd, folders);
	}
	const inserted = await sql.begin(async (tx) => {
		// Shared with other ingests, exclusive with a delete: a batch in flight cannot bring a deleted session back.
		await tx`SELECT pg_advisory_xact_lock_shared(${DELETE_LOCK})`;
		const added = await tx`INSERT INTO xm.events (uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client)
			SELECT uuid, session_id, ts, kind, tool, text, coalesce((SELECT s.project FROM xm.sessions s WHERE s.session_id = r.session_id AND s.moved), project), cwd, machine, account, client
			FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS r(uuid text, session_id text, ts timestamptz,
				kind text, tool text, text text, project text, cwd text, machine text, account text, client text)
			WHERE NOT EXISTS (SELECT 1 FROM xm.deleted_sessions d WHERE d.session_id = r.session_id)
			ON CONFLICT (uuid) DO NOTHING
			RETURNING uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client`;
		// Session rows are folded from only the newly inserted events, so re-ingesting never double counts.
		const folded: { session_id: string; project: string; fresh: boolean }[] = await tx`INSERT INTO xm.sessions AS s (session_id, project, cwd, machine, account, client, first_ts, last_ts, first_prompt, last_reply, last_reply_ts, events, title)
			SELECT session_id, (array_agg(project ORDER BY ts))[1], (array_agg(cwd ORDER BY ts) FILTER (WHERE cwd IS NOT NULL))[1], min(machine), min(account), min(client), min(ts), max(ts),
				left((array_agg(text ORDER BY ts) FILTER (WHERE kind = 'prompt'))[1], 2000),
				left((array_agg(text ORDER BY ts DESC) FILTER (WHERE kind = 'reply'))[1], 4000),
				max(ts) FILTER (WHERE kind = 'reply'), count(*), (array_agg(text) FILTER (WHERE tool = ${NAME_TOOL} AND starts_with(uuid, 'title:')))[1]
			FROM jsonb_to_recordset(${JSON.stringify(added)}::text::jsonb) AS a(uuid text, session_id text, ts timestamptz, kind text,
				tool text, text text, project text, cwd text, machine text, account text, client text)
			GROUP BY session_id
			ON CONFLICT (session_id) DO UPDATE SET
				-- A session belongs to the project in which it began, also when an import brings its events in another order.
				project = CASE WHEN EXCLUDED.first_ts < s.first_ts AND NOT s.moved THEN EXCLUDED.project ELSE s.project END,
				cwd = CASE WHEN EXCLUDED.first_ts < s.first_ts THEN coalesce(EXCLUDED.cwd, s.cwd) ELSE coalesce(s.cwd, EXCLUDED.cwd) END,
				first_ts = least(s.first_ts, EXCLUDED.first_ts), last_ts = greatest(s.last_ts, EXCLUDED.last_ts),
				first_prompt = CASE WHEN EXCLUDED.first_ts < s.first_ts OR s.first_prompt IS NULL
					THEN coalesce(EXCLUDED.first_prompt, s.first_prompt) ELSE s.first_prompt END,
				last_reply = CASE WHEN EXCLUDED.last_reply_ts IS NOT NULL AND (s.last_reply_ts IS NULL OR EXCLUDED.last_reply_ts >= s.last_reply_ts)
					THEN EXCLUDED.last_reply ELSE s.last_reply END,
				last_reply_ts = greatest(s.last_reply_ts, EXCLUDED.last_reply_ts),
				account = coalesce(s.account, EXCLUDED.account), client = coalesce(s.client, EXCLUDED.client),
				title = coalesce(s.title, EXCLUDED.title), events = s.events + EXCLUDED.events
			RETURNING session_id, project, xmax = 0 AS fresh`;
		await tagFresh(tx, folded.filter((s) => s.fresh));
		await storeTokens(tx, open.flatMap((e) => (e.tokens ?? []).map((t) => ({ ...t, session_id: e.session_id }))));
		if (body.own === true) {
			// The machine that ran these events wins the label over a synced copy ingested elsewhere first. Only this
			// batch's events: earlier turns of the session may have run on another machine or account.
			const { machine, account } = rows[0];
			const sessions = [...new Set(rows.map((r) => r.session_id))];
			await tx`UPDATE xm.events SET machine = ${machine}, account = coalesce(${account}, account)
				WHERE uuid = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(rows.map((r) => r.uuid))}::text::jsonb))) AND (machine <> ${machine} OR account IS DISTINCT FROM coalesce(${account}, account))`;
			await tx`UPDATE xm.sessions SET machine = ${machine}, account = coalesce(${account}, account)
				WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(sessions)}::text::jsonb))) AND (machine <> ${machine} OR account IS DISTINCT FROM coalesce(${account}, account))`;
		}
		return added.length;
	});
	return json(200, { inserted, ...(open.length < events.length ? { private: events.length - open.length } : {}) });
}

/** Gives sessions that are stored for the first time the tags of their project. */
async function tagFresh(tx: Query, sessions: { session_id: string; project: string }[]): Promise<void> {
	if (sessions.length === 0) return;
	const rules = await projectTags(tx);
	const rows = sessions.flatMap((s) => rules.filter((r) => r.project === s.project).map((r) => ({ session_id: s.session_id, text: r.tag, uuid: tagUuid(s.session_id, r.tag) })));
	if (rows.length === 0) return;
	await tx`WITH added AS (INSERT INTO xm.events (uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client)
			SELECT r.uuid, session_id, first_ts, 'tool', 'session_tag', r.text, project, cwd, machine, account, client
			FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS r(uuid text, session_id text, text text) JOIN xm.sessions USING (session_id)
			ON CONFLICT (uuid) DO NOTHING RETURNING session_id)
		UPDATE xm.sessions s SET events = s.events + a.n FROM (SELECT session_id, count(*)::int AS n FROM added GROUP BY 1) a WHERE s.session_id = a.session_id`;
}

/** A caller's mistake: answered as 400 with this message. */
class BadRequest extends Error {}

/** A request's JSON object. Anything else (null, a list, a number) is the caller's mistake. */
async function objectBody(request: Request): Promise<Record<string, unknown>> {
	const body: unknown = await request.json();
	if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("the body must be a JSON object");
	return body as Record<string, unknown>;
}

const optional = (raw: unknown, name: string): string | null => {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== "string") throw new BadRequest(`${name} must be a string`);
	return clean(raw.trim()) as string || null;
};

/** The project that a request is about: the one named, or that of the folder `cwd` when it lies in a folder that holds projects. */
async function projectParam(sql: Db, rawProject: unknown, rawCwd: unknown): Promise<string | null> {
	const project = optional(rawProject, "project"), cwd = optional(rawCwd, "cwd");
	return cwd === null ? project : projectOf(cwd, await projectFolders(sql));
}

const KINDS = ["prompt", "reply", "tool"];
const kindOf = (raw: unknown): string | null => {
	const kind = optional(raw, "kind");
	if (kind !== null && !KINDS.includes(kind)) throw new BadRequest(`kind must be one of ${KINDS.join(", ")}`);
	return kind;
};

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

/** "7d", "12h", "30m", "2w" ago, or an ISO date/time (UTC when it has no zone) -> ISO timestamp. */
export function parseTime(raw: unknown, name: string, now = Date.now()): string | null {
	const value = optional(raw, name);
	if (value === null) return null;
	const ago = value.match(/^(\d{1,5})([mhdw])$/);
	if (ago) return new Date(now - Number(ago[1]) * UNIT_MS[ago[2]]).toISOString();
	const iso = value.match(/^(\d{4})-(\d\d)-(\d\d)(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/);
	const time = iso ? Date.parse(iso[4] && !iso[7] ? `${value}Z` : value) : Number.NaN;
	// Date.parse rolls 2026-02-30 over to March: the day must exist in its month.
	const dayExists = iso !== null && Number(iso[3]) >= 1 && Number(iso[3]) <= new Date(Date.UTC(Number(iso[1]), Number(iso[2]), 0)).getUTCDate();
	if (!Number.isFinite(time) || !dayExists) throw new BadRequest(`${name} must be like 7d, 12h, 2026-01-31 or 2026-01-31T09:00:00Z`);
	return new Date(time).toISOString();
}

/** The terms of a websearch query: quoted phrases stay whole, `negated` marks -word and -"a phrase". */
function termsOf(query: string): { text: string; quoted: boolean; negated: boolean }[] {
	return [...query.matchAll(/(-?)"([^"]*)"?|(\S+)/g)].map((m) => {
		if (m[3] === undefined) return { text: m[2], quoted: true, negated: m[1] === "-" };
		const negated = m[3].length > 1 && m[3].startsWith("-");
		return { text: negated ? m[3].slice(1) : m[3], quoted: false, negated };
	});
}

const HAS_PATH = /[/\\]|\w:\d/;
const splitPath = (s: string) => s.replace(/[/\\:]/g, " ").trim();

/**
 * `deploy*` finds words that begin with deploy. websearch_to_tsquery drops the star: STAR holds its place, and becomes ":*" in the
 * result. After a digit it is a number, because letters there would make two words of 2.4*.
 */
const STAR = { letters: "xqstarqx", digits: "90718253649" }, STAR_END = `(${STAR.letters}|${STAR.digits})'`, BEGINS = "':*";
const BEGINNING = /[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]*[\p{L}\p{M}\p{N}_]\*$/u;
const starred = (term: { text: string; quoted: boolean }) => !term.quoted && BEGINNING.test(term.text);

/** More words than this are a text that was pasted, not a search. */
const MAX_TRIED = 8;
const written = (t: { text: string; quoted: boolean; negated: boolean }) => `${t.negated ? "-" : ""}${t.quoted ? `"${t.text}"` : t.text}`;

/** The same query with every plain word as a beginning, or null when that is no other query. */
export function widened(query: string): string | null {
	const terms = termsOf(query), wide = terms.map((t) => (!t.quoted && !t.negated && t.text.toUpperCase() !== "OR" && !UNSPACED.test(t.text) && BEGINNING.test(`${t.text}*`) ? { ...t, text: `${t.text}*` } : t));
	return wide.every((t, n) => t === terms[n]) ? null : wide.map(written).join(" ");
}

/** The words that must all match, apart from those that must not. Null when there is nothing to leave out. */
export function requiredWords(query: string): { words: string[]; without: string[] } | null {
	const terms = termsOf(query), wanted = [...new Set(terms.filter((t) => !t.negated && /[\p{L}\p{N}]/u.test(t.text)).map(written))];
	if (terms.some((t) => !t.quoted && t.text.toUpperCase() === "OR") || wanted.length < 2 || wanted.length > MAX_TRIED) return null;
	return { words: wanted, without: terms.filter((t) => t.negated).map(written) };
}

/** Rewrites path terms to phrases of their parts, matching how the fts column indexes them, and marks beginnings of words. */
export function toWebQuery(query: string): string {
	return termsOf(query).map((term) => {
		const { quoted, negated } = term, text = starred(term) ? `${term.text.slice(0, -1)}${/\d\*$/.test(term.text) ? STAR.digits : STAR.letters}` : term.text;
		const isPath = HAS_PATH.test(text);
		const body = isPath ? splitPath(text) : text;
		if (!body.trim()) return "";
		return `${negated ? "-" : ""}${quoted || isPath ? `"${body}"` : body}`;
	}).filter(Boolean).join(" ");
}

/** Scripts written without spaces between words. The full-text index holds a whole run of them as one word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const RUNS = new RegExp(`${UNSPACED.source}+`, "gu");

/**
 * A query with words in such a script, as alternatives (OR) that each need `web` in the index, every text of `has` and none
 * of `not`. Null when the index alone can answer, as for most queries.
 */
export function unspacedQuery(query: string): { web: string; has: string[]; not: string[] }[] | null {
	if (!UNSPACED.test(query)) return null;
	const groups: { terms: string[]; has: string[]; not: string[] }[] = [{ terms: [], has: [], not: [] }];
	for (const { text, quoted, negated } of termsOf(query)) {
		const group = groups.at(-1)!;
		if (!quoted && !negated && text.toUpperCase() === "OR") groups.push({ terms: [], has: [], not: [] });
		else if (UNSPACED.test(text)) group[negated ? "not" : "has"].push(text.trim().toLowerCase());
		else group.terms.push(`${negated ? "-" : ""}${quoted ? `"${text}"` : text}`);
	}
	return groups.map(({ terms, has, not }) => ({ web: toWebQuery(terms.join(" ")), has, not })).filter((g) => g.web || g.has.length + g.not.length > 0);
}

const SNIPPET = 400;

/** The part of a text that shows most of the query's words: its start when that already does, else a later window. */
export function snippet(text: string, query: string): string {
	if (text.length <= SNIPPET) return text;
	const words = [...new Set(termsOf(query).filter((t) => !t.negated && (t.quoted || t.text !== "OR"))
		.map((t) => (starred(t) ? { ...t, text: t.text.slice(0, -1) } : t)).flatMap((t) => (HAS_PATH.test(t.text) ? splitPath(t.text) : t.text).toLowerCase().split(/\s+/)).filter(Boolean))];
	// Lower-casing can change the length of rare characters; then positions would be off, so match case-sensitively.
	const lowered = text.toLowerCase();
	const lower = lowered.length === text.length ? lowered : text;
	const countIn = (from: number) => {
		const part = lower.slice(from, from + SNIPPET);
		return words.filter((w) => part.includes(w)).length;
	};
	let start = 0, best = countIn(0);
	for (const word of words) {
		for (let at = lower.indexOf(word), n = 0; at >= 0 && n < 50 && best < words.length; at = lower.indexOf(word, at + word.length), n++) {
			const from = Math.max(0, at - 80);
			const count = countIn(from);
			if (count > best) { best = count; start = from; }
		}
	}
	// A cut through an emoji leaves half a surrogate pair at either end: drop it.
	const part = text.slice(start, start + SNIPPET).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
	return start > 0 ? `…${part}` : part;
}

// Relevance is ranked over this many of the newest matches, so a common word cannot make one search rank the whole table.
const RANK_POOL = 2000;

const MAX_QUERY = 2000;

/** The first match of each session, with the number of its matches among those given. They come without their texts, which are read only for what is shown. */
async function firstOfSessions<R extends { uuid: string; session_id: string; text: string }>(sql: Db, found: R[], limit: number): Promise<(R & { matches: number })[]> {
	const sessions = [...Map.groupBy(found, (r) => r.session_id).values()].slice(0, limit).map((own) => ({ ...own[0]!, matches: own.length }));
	const texts: { uuid: string; text: string }[] = await sql`SELECT uuid, text FROM xm.events WHERE uuid = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(sessions.map((s) => s.uuid))}::text::jsonb)))`;
	const of = new Map(texts.map((t) => [t.uuid, t.text]));
	return sessions.map((s) => ({ ...s, text: of.get(s.uuid) ?? "" }));
}

/** Most texts hold none of the words. One plain comparison with these patterns leaves those out, far faster than the exact check. These scripts have no upper case. */
function roughly(groups: { has: string[] }[]): string {
	const runs = groups.map((g) => g.has.flatMap((w) => w.match(RUNS) ?? []).sort((a, b) => b.length - a.length)[0]);
	return JSON.stringify(runs.includes(undefined!) ? ["%"] : runs.map((run) => `%${run}%`));
}

/** When the newest 5,000 events of a search begin, or null when there are fewer. Read by time alone: sorting all texts to take the newest would fill the disk of a large memory. */
async function startOfNewest(sql: Db, f: { session: string | null; project: string | null; since: string | null; until: string | null }): Promise<string | null> {
	const [first] = await sql`SELECT ts::text AS ts FROM xm.events
		WHERE (${f.session}::text IS NULL OR session_id = ${f.session})
		  AND (${f.project}::text IS NULL OR project = ${f.project})
		  AND (${f.since}::timestamptz IS NULL OR ts >= ${f.since}::timestamptz)
		  AND (${f.until}::timestamptz IS NULL OR ts < ${f.until}::timestamptz)
		ORDER BY events.ts DESC LIMIT 1 OFFSET 4999`;
	return first?.ts ?? null;
}

/**
 * Looks through the texts themselves, the newest first, because the index cannot find a part of a run. Slower than the index, so
 * it reads in steps and stops as soon as there are enough matches.
 */
async function searchUnspaced(sql: Db, query: string, groups: { web: string; has: string[]; not: string[] }[], f: { limit: number; session: string | null; project: string | null; machine: string | null;
	client: string | null; kind: string | null; tool: string | null; tag: string | null; since: string | null; until: string | null; relevance: boolean; oldest: boolean; sessions: number | null }) {
	const wants = JSON.stringify(groups);
	const words = JSON.stringify([...new Set(groups.flatMap((g) => g.has))]);
	const rough = roughly(groups);
	// The sum keeps a server from reading the texts one by one along the index on the time: several processes read all of them sooner. The built-in database has only one.
	const match = (from: string | null) => sql`SELECT uuid, session_id, ts, kind, tool, CASE WHEN ${f.sessions !== null}::boolean THEN '' ELSE text END AS text, project, machine, account, client FROM xm.events e
		WHERE (${f.session}::text IS NULL OR session_id = ${f.session})
		  AND (${f.project}::text IS NULL OR project = ${f.project})
		  AND (${from}::timestamptz IS NULL OR ts >= ${from}::timestamptz)
		  AND (${f.until}::timestamptz IS NULL OR ts < ${f.until}::timestamptz)
		  AND text LIKE ANY (ARRAY(SELECT jsonb_array_elements_text(${rough}::text::jsonb)))
		  AND (${f.machine}::text IS NULL OR machine = ${f.machine})
		  AND (${f.client}::text IS NULL OR lower(client) = lower(${f.client}))
		  AND (${f.kind}::text IS NULL OR kind = ${f.kind})
		  AND (${f.tool}::text IS NULL OR lower(tool) = lower(${f.tool}))
		  AND (${f.tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${f.tag}))
		  AND EXISTS (SELECT 1 FROM jsonb_to_recordset(${wants}::text::jsonb) AS g(web text, has jsonb, "not" jsonb)
			WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(g.has) w WHERE strpos(lower(e.text), w) = 0)
			  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(g."not") w WHERE strpos(lower(e.text), w) > 0)
			  AND (g.web = '' OR e.fts @@ regexp_replace(websearch_to_tsquery('simple', g.web)::text, ${STAR_END}, ${BEGINS}, 'g')::tsquery))
		ORDER BY CASE WHEN ${f.relevance}::boolean THEN (SELECT sum((length(e.text) - length(replace(lower(e.text), w, '')))::float8 / length(w))
			FROM jsonb_array_elements_text(${words}::text::jsonb) w) / (1 + ln(1 + length(e.text))) ELSE 0 END DESC NULLS LAST, CASE WHEN ${f.oldest}::boolean THEN ts END, CASE WHEN ${!sql.builtIn}::boolean THEN ts + interval '0' END DESC, ts DESC LIMIT ${f.limit}`;
	// The best match may be old, so only a search for the newest can stop early.
	const from = f.relevance || f.oldest ? null : await startOfNewest(sql, f), newest = from === null ? [] : await match(from);
	const found = newest.length === f.limit ? newest : await match(f.since), rows = f.sessions === null ? found : await firstOfSessions(sql, found, f.sessions);
	return rows.map((r: { text: string }) => ({ ...r, text: snippet(r.text, query) }));
}

interface Filter { /** One match for each of so many sessions. */ sessions: number | null; oldest: boolean; limit: number; session: string | null; project: string | null; machine: string | null; client: string | null; kind: string | null; tool: string | null; tag: string | null; since: string | null; until: string | null }

/** Finds a text as it stands, with its punctuation and capitals, which the index does not hold. The input of a tool is JSON, so there the text is also looked for as JSON writes it. */
async function searchExact(sql: Db, wanted: string, f: Filter) {
	const forms = [...new Set([wanted, JSON.stringify(wanted).slice(1, -1)])], [plain, escaped = plain] = forms.map((form) => `%${form.replace(/[\\%_]/g, "\\$&")}%`); // LIKE is about 3 times as fast as strpos
	const match = (from: string | null) => sql`SELECT uuid, session_id, ts, kind, tool, CASE WHEN ${f.sessions !== null}::boolean THEN '' ELSE text END AS text, project, machine, account, client FROM xm.events e
		WHERE (${f.session}::text IS NULL OR session_id = ${f.session})
		  AND (${f.project}::text IS NULL OR project = ${f.project})
		  AND (${from}::timestamptz IS NULL OR ts >= ${from}::timestamptz)
		  AND (${f.until}::timestamptz IS NULL OR ts < ${f.until}::timestamptz)
		  AND (text LIKE ${plain} OR (kind = 'tool' AND ${escaped}::text <> ${plain}::text AND text LIKE ${escaped}))
		  AND (${f.machine}::text IS NULL OR machine = ${f.machine})
		  AND (${f.client}::text IS NULL OR lower(client) = lower(${f.client}))
		  AND (${f.kind}::text IS NULL OR kind = ${f.kind})
		  AND (${f.tool}::text IS NULL OR lower(tool) = lower(${f.tool}))
		  AND (${f.tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${f.tag}))
		ORDER BY CASE WHEN ${f.oldest}::boolean THEN ts END, CASE WHEN ${!sql.builtIn}::boolean THEN ts + interval '0' END DESC, ts DESC LIMIT ${f.limit}`;
	const from = f.oldest ? null : await startOfNewest(sql, f), newest = from === null ? [] : await match(from);
	const found = newest.length === f.limit ? newest : await match(f.since), rows = f.sessions === null ? found : await firstOfSessions(sql, found, f.sessions);
	return rows.map((r: { text: string }) => {
		const at = Math.max(0, ...forms.map((form) => r.text.indexOf(form))), start = r.text.length <= SNIPPET || at < SNIPPET / 2 ? 0 : at - 80;
		return { ...r, text: `${start > 0 ? "…" : ""}${r.text.slice(start, start + SNIPPET).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "")}` };
	});
}

async function find(sql: Db, body: Record<string, unknown>, end?: string): Promise<Response> {
	// The database fails on a query of many thousand words, such as a pasted file.
	const query = optional(body.query, "query")?.slice(0, MAX_QUERY).trimEnd();
	if (!query) return json(400, { error: "query is required" });
	const given = optional(body.session, "session");
	if (given !== null && optional(body.project, "project") !== null) throw new BadRequest("give a session or a project, not both");
	const found = given === null ? null : await findSession(sql, given);
	if (found === undefined) return json(404, { error: "session not found" });
	const session: string | null = found?.session_id ?? null;
	const project = session === null ? await projectParam(sql, body.project, body.cwd) : null;
	const machine = optional(body.machine, "machine"), client = optional(body.client, "client");
	const kind = kindOf(body.kind), tool = optional(body.tool, "tool"), tag = oneTag(body.tag);
	const since = parseTime(body.since, "since");
	const until = end ?? parseTime(body.until, "until");
	const sort = optional(body.sort, "sort") ?? "recent";
	if (sort !== "recent" && sort !== "relevance" && sort !== "oldest") throw new BadRequest("sort must be recent, oldest or relevance");
	if (body.per !== undefined && body.per !== null && body.per !== "session") throw new BadRequest("per must be session");
	const shown = clampLimit(body.limit, 20, 50), sessions = body.per === "session" ? shown : null, limit = sessions === null ? shown : RANK_POOL;
	const oldest = sort === "oldest", about = { project, session, ...(sessions === null ? {} : { per: "session" }), ...(tool === null ? {} : { tool }), ...(tag === null ? {} : { tag }), ...(oldest ? { sort } : {}) };
	// As below, a common word is found soon: here among the oldest events. Only without enough matches there, all are searched.
	if (oldest && end === undefined && sessions === null) {
		const [first] = await sql`SELECT (ts + interval '1 millisecond')::text AS ts FROM xm.events
			WHERE (${session}::text IS NULL OR session_id = ${session})
			  AND (${project}::text IS NULL OR project = ${project})
			  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
			  AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			ORDER BY events.ts LIMIT 1 OFFSET 4999`;
		if (first) {
			const early = await find(sql, body, first.ts), { results } = await early.clone().json() as { results: unknown[] };
			if (results.length === limit) return early;
		}
	}
	if (body.exact !== undefined && typeof body.exact !== "boolean") throw new BadRequest("exact must be true or false");
	if (body.exact === true) {
		if (sort === "relevance") throw new BadRequest("an exact search is sorted by time");
		return json(200, { ...about, exact: true, results: await searchExact(sql, query, { limit, session, project, machine, client, kind, tool, tag, since, until, oldest, sessions }) });
	}
	const web = toWebQuery(query);
	const unspaced = unspacedQuery(query);
	if (unspaced) return json(200, { ...about, results: await searchUnspaced(sql, query, unspaced, { limit, session, project, machine, client, kind, tool, tag, since, until, relevance: sort === "relevance", oldest, sessions }) });
	const [{ terms }] = await sql`SELECT regexp_replace(websearch_to_tsquery('simple', ${web})::text, ${STAR_END}, ${BEGINS}, 'g') AS terms`;
	const relevance = sort === "relevance";
	const wanted = relevance ? RANK_POOL : limit;
	// A common word is in most events, so the newest ones hold enough matches. For a rare word they do not, and the
	// full-text index finds its few matches fast. Asking that index for a common word would read most of the table.
	const newest = oldest ? [] : await sql`SELECT uuid FROM (
			SELECT uuid, session_id, ts, fts, machine, client, kind, tool FROM xm.events
			WHERE (${session}::text IS NULL OR session_id = ${session})
			  AND (${project}::text IS NULL OR project = ${project})
			  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
			  AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			ORDER BY ts DESC LIMIT ${Math.max(5000, wanted * 10)}) e
		WHERE fts @@ ${terms}::text::tsquery
		  AND (${machine}::text IS NULL OR machine = ${machine})
		  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
		  AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${tool}::text IS NULL OR lower(tool) = lower(${tool}))
		  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
		ORDER BY ts DESC LIMIT ${wanted}`;
	// "+ interval '0'" keeps the planner from walking through all events by time, which is slow when nothing matches.
	const pool = newest.length === wanted ? newest : await sql`SELECT uuid FROM xm.events
		WHERE fts @@ ${terms}::text::tsquery
		  AND (${session}::text IS NULL OR session_id = ${session})
		  AND (${project}::text IS NULL OR project = ${project})
		  AND (${machine}::text IS NULL OR machine = ${machine})
		  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
		  AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${tool}::text IS NULL OR lower(tool) = lower(${tool}))
		  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
		  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
		  AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
		ORDER BY CASE WHEN ${oldest}::boolean THEN ts END, ts + interval '0' DESC LIMIT ${wanted}`;
	const ids = JSON.stringify(pool.map((r: { uuid: string }) => r.uuid));
	const top = await sql`WITH top AS (
			SELECT uuid, CASE WHEN ${relevance}::boolean THEN ts_rank_cd(fts, ${terms}::text::tsquery, 1) ELSE 0 END AS score
			FROM xm.events WHERE uuid = ANY (ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)))
			ORDER BY score DESC, CASE WHEN ${oldest}::boolean THEN ts END, ts DESC LIMIT ${limit})
		SELECT e.uuid, e.session_id, e.ts, e.kind, e.tool, CASE WHEN ${sessions !== null}::boolean THEN '' ELSE e.text END AS text, e.project, e.machine, e.account, e.client
		FROM top JOIN xm.events e USING (uuid) ORDER BY top.score DESC, CASE WHEN ${oldest}::boolean THEN e.ts END, e.ts DESC`;
	const rows = sessions === null ? top : await firstOfSessions(sql, top, sessions);
	return json(200, { ...about, results: rows.map((r: { text: string }) => ({ ...r, text: snippet(r.text, query) })) });
}

/** The query with as few words left out as it takes to match, or else any of its words. Null when none of them matches. */
async function fewerWords(query: string, matches: (query: string) => Promise<boolean>): Promise<string | null> {
	const required = requiredWords(query);
	if (required === null) return null;
	const all = (words: string[]) => [...words, ...required.without].join(" ");
	const known: string[] = [];
	for (const word of required.words) if (await matches(all([word]))) known.push(word);
	if (known.length === 0) return null;
	if (known.length < required.words.length && await matches(all(known))) return all(known);
	// The last words of a search tend to be the ones that were added to narrow it down.
	if (known.length > 2) for (let n = known.length - 1; n >= 0; n--) {
		const rest = all(known.filter((_, i) => i !== n));
		if (await matches(rest)) return rest;
	}
	return known.map((word) => all([word])).join(" OR ");
}

/** The words of so many of the newest events are looked through for another spelling. More would take longer than a second. */
const SPELLING_POOL = 10_000;

/** The query with each word that the whole memory does not know in the spelling of a close one that it knows. Null without such a word. */
async function respelled(sql: Db, query: string, project: string | null): Promise<{ query: string; words: Record<string, string> } | null> {
	const terms = termsOf(query), words: Record<string, string> = {};
	if (terms.length > MAX_TRIED) return null;
	for (const { text } of terms.filter((t) => !t.quoted && !t.negated && canRespell(t.text) && !UNSPACED.test(t.text))) {
		const [{ known }] = await sql`SELECT EXISTS (SELECT 1 FROM xm.events WHERE fts @@ plainto_tsquery('simple', ${text})) AS known`;
		if (known) continue;
		const from = text.length - allowed(text), to = text.length + allowed(text);
		const near = closest(text, await sql`SELECT word, ndoc FROM ts_stat(format('SELECT fts FROM xm.events WHERE (%1$L::text IS NULL OR project = %1$L) ORDER BY ts DESC LIMIT %2$s', ${project}::text, ${SPELLING_POOL}::int))
			WHERE length(word) BETWEEN ${from}::int AND ${to}::int AND starts_with(word, lower(left(${text}::text, 1)))`);
		if (near !== null) words[text] = near;
	}
	return Object.keys(words).length === 0 ? null : { query: terms.map((t) => written(!t.quoted && !t.negated && Object.hasOwn(words, t.text) ? { ...t, text: words[t.text]! } : t)).join(" "), words };
}

/** Without a match, `try` is a wider query that has some. */
async function search(sql: Db, body: Record<string, unknown>): Promise<Response> {
	if (body.suggest !== undefined && typeof body.suggest !== "boolean") throw new BadRequest("suggest must be true or false");
	const response = await find(sql, body);
	// A wider query takes many searches, and the hook before every prompt has no use for one.
	if (body.suggest === false) return response;
	if (!response.ok) return response;
	const found = await response.json() as { project: string | null; results: unknown[] };
	if (found.results.length > 0) return json(200, found);
	const given = (body.query as string).slice(0, MAX_QUERY).trim();
	const matches = async (query: string) => query.length <= MAX_QUERY && ((await (await find(sql, { ...body, query, limit: 1 })).json()) as { results?: unknown[] }).results?.length === 1;
	const wide = widened(given);
	if (wide !== null && await matches(wide)) return json(200, { ...found, try: wide });
	const other = body.exact === true ? null : await respelled(sql, given, found.project);
	if (other !== null && await matches(other.query)) return json(200, { ...found, try: other.query, respelled: other.words });
	const fewer = await fewerWords(given, matches);
	return json(200, fewer === null ? found : { ...found, try: fewer });
}

const FILE_POOL = 2000;

/** Sessions with a tool call that changed or named a file, the latest first. A call that only names it may read it, run it or list it. */
async function file(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const path = cleanPath(param("path") ?? "");
	// A quote would end the phrase that is searched for.
	if (!/[\p{L}\p{N}]/u.test(path) || path.includes('"') || path.length > 1000) throw new BadRequest("path must be a file name or path, such as src/main.ts");
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until");
	const changed = param("changed") ?? "false";
	if (changed !== "true" && changed !== "false") throw new BadRequest("changed must be true or false");
	const limit = clampLimit(param("limit"), 20, 100);
	const rows = await sql`WITH named AS MATERIALIZED (
			SELECT uuid, session_id, ts, tool, text FROM xm.events
			WHERE kind = 'tool' AND tool IS DISTINCT FROM 'subagent' AND fts @@ websearch_to_tsquery('simple', ${`"${splitPath(path)}"`})
			  AND (${project}::text IS NULL OR project = ${project})
			  AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
			  AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			ORDER BY ts + interval '0' DESC LIMIT ${FILE_POOL}),
		calls AS (SELECT uuid, session_id, ts, lower(tool) IN (SELECT jsonb_array_elements_text(${JSON.stringify(EDIT_TOOLS)}::text::jsonb))
			AND text ~* ${editPattern(path)} AS edit FROM named),
		found AS (SELECT session_id, min(ts) AS first_ts, max(ts) AS last_ts, count(*)::int AS calls, (count(*) FILTER (WHERE edit))::int AS changes,
				(array_agg(uuid ORDER BY edit DESC, ts DESC, length(uuid) DESC, uuid DESC))[1] AS event
			FROM calls GROUP BY session_id)
		SELECT f.*, s.project, s.machine, s.client, left(coalesce(s.title, s.first_prompt), 240) AS first_prompt, (SELECT count(*)::int FROM named) AS pool
		FROM found f JOIN xm.sessions s USING (session_id)
		WHERE NOT ${changed === "true"}::boolean OR f.changes > 0
		ORDER BY f.last_ts DESC, session_id LIMIT ${limit}`;
	return json(200, { project, ...(tag === null ? {} : { tag }), path, truncated: rows[0]?.pool === FILE_POOL, sessions: rows.map(({ pool: _, ...r }: Record<string, unknown>) => r) });
}

const CHANGE_POOL = 5000;

interface Listed { uuid: string; session_id: string; ts: string; text: string; cwd: string | null; project: string; machine: string }

/** The newest events that a list is made of: calls of some tools, or texts that hold a part. The parameters say of which session or project, machine, tool and time. */
async function newestOf(sql: Db, url: URL, tools: string[] | null, part: string | null, kind: string | null = null): Promise<{ project: string | null; session: string | null; tag?: string; limit: number; sort: string; rows: Listed[] } | null> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const given = param("session");
	if (given !== null && param("project") !== null) throw new BadRequest("give a session or a project, not both");
	const found = given === null ? null : await findSession(sql, given);
	if (given !== null && !found) return null;
	const session: string | null = found?.session_id ?? null;
	const project = session === null ? await projectParam(sql, param("project"), param("cwd")) : null, machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until");
	const limit = clampLimit(param("limit"), 20, 100), names = tools && JSON.stringify(tools), sort = param("sort") ?? "recent";
	if (sort !== "recent" && sort !== "often") throw new BadRequest("sort must be recent or often");
	const rows: Listed[] = await sql`SELECT uuid, session_id, ts, text, cwd, project, machine FROM xm.events
		WHERE (${names}::text IS NULL OR (kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${names}::text::jsonb))))
		  AND (${part}::text IS NULL OR strpos(text, ${part}) > 0) AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${session}::text IS NULL OR session_id = ${session})
		  AND (${project}::text IS NULL OR project = ${project})
		  AND (${machine}::text IS NULL OR machine = ${machine})
		  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
		  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
		  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
		  AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
		ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT ${CHANGE_POOL}`;
	return { project, session, ...(tag === null ? {} : { tag }), sort, limit, rows };
}

/** Each thing once, with how often and in how many sessions it was there. The rows are the newest first, so the first sight of a thing is its latest. */
function counted(rows: Listed[], sort: string, things: (row: Listed) => string[]) {
	const seen = new Map<string, { thing: string; row: Listed; times: number; sessions: Set<string> }>();
	for (const row of rows) for (const thing of new Set(things(row))) {
		const key = JSON.stringify([row.project, thing]), before = seen.get(key);
		if (before) { before.times++; before.sessions.add(row.session_id); }
		else seen.set(key, { thing, row, times: 1, sessions: new Set([row.session_id]) });
	}
	const all = [...seen.values()];
	return sort === "often" ? all.sort((a, b) => b.times - a.times) : all; // sort keeps the order of equals: the latest first
}

const NO_SESSION = () => json(404, { error: "session not found" });
const latest = ({ row, sessions }: { row: Listed; sessions: Set<string> }) => ({ sessions: sessions.size, last_ts: row.ts, machine: row.machine, session_id: row.session_id, event: row.uuid });
/** The words that must all be in a thing, in any order and case. */
function wordFilter(url: URL): (text: string) => boolean {
	const words = (optional(url.searchParams.get("query"), "query") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	return (text) => words.every((word) => text.toLowerCase().includes(word));
}

/** The files that edit tools changed, the latest or the most often changed first. What a shell command changed is not known. */
async function files(sql: Db, url: URL): Promise<Response> {
	const wanted = wordFilter(url), found = await newestOf(sql, url, EDIT_TOOLS, null);
	if (!found) return NO_SESSION();
	const { rows, limit, ...about } = found, all = counted(rows, about.sort, (row) => editedPaths(row.text).map((p) => pathInProject(p, row.cwd, row.project)).filter(wanted));
	return json(200, { ...about, total: all.length, truncated: rows.length === CHANGE_POOL,
		files: all.slice(0, limit).map((f) => ({ path: f.thing, project: f.row.project, changes: f.times, ...latest(f) })) });
}

/** What was asked more than once, the most often asked first. Case, spaces and the end of the sentence make no difference. */
async function prompts(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until"), limit = clampLimit(param("limit"), 20, 100);
	const words = (param("query") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	const rows = await sql`WITH asked AS (SELECT uuid, session_id, ts, project, machine, rtrim(lower(translate(left(text, 2000), E' \\n\\r\\t', '')), '.!?') AS same, lower(text) AS words
			FROM xm.events WHERE kind = 'prompt' AND client IS DISTINCT FROM 'note'
			  AND (${project}::text IS NULL OR project = ${project}) AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz) AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)),
		often AS (SELECT count(*)::int AS times, count(DISTINCT session_id)::int AS sessions, count(DISTINCT project)::int AS projects, max(ts) AS last_ts, (array_agg(uuid ORDER BY ts DESC, uuid DESC))[1] AS event
			FROM asked WHERE same <> '' AND words LIKE ALL (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`))}::text::jsonb)))
			GROUP BY md5(same) HAVING count(*) > 1)
		SELECT left(e.text, ${CLIPPED}) AS prompt, o.*, e.project, e.machine, e.session_id, (SELECT count(*)::int FROM often) AS total
		FROM (SELECT * FROM often ORDER BY times DESC, last_ts DESC, event LIMIT ${limit}) o JOIN xm.events e ON e.uuid = o.event ORDER BY times DESC, last_ts DESC, event`;
	return json(200, { project, ...(tag === null ? {} : { tag }), total: rows[0]?.total ?? 0, prompts: rows.map(({ total: _, ...r }: Record<string, unknown>) => r) });
}

const RELATED_FILES = 10;

/** The sessions of the same project that changed the same files. A file that few sessions changed says more than one that all of them did. */
async function related(sql: Db, url: URL): Promise<Response> {
	const id = optional(url.searchParams.get("id"), "id");
	if (id === null) throw new BadRequest("id is required");
	const session = await findSession(sql, id);
	if (!session) return json(404, { error: "session not found" });
	const limit = clampLimit(optional(url.searchParams.get("limit"), "limit"), 10, 50);
	const edits = (only: string | null): Promise<{ session_id: string; text: string; cwd: string | null; project: string }[]> => sql`SELECT session_id, text, cwd, project FROM xm.events
		WHERE kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${JSON.stringify(EDIT_TOOLS)}::text::jsonb)) AND project = ${session.project}
		  AND (${only}::text IS NULL OR session_id = ${only})
		ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT ${CHANGE_POOL}`;
	const paths = (e: { text: string; cwd: string | null; project: string }) => editedPaths(e.text).map((p) => pathInProject(p, e.cwd, e.project));
	const mine = new Set((await edits(session.session_id)).flatMap(paths));
	const pool = mine.size > 0 ? await edits(null) : [];
	const others = new Map<string, Set<string>>();
	for (const e of pool) {
		if (e.session_id === session.session_id) continue;
		for (const path of paths(e)) if (mine.has(path)) others.set(e.session_id, (others.get(e.session_id) ?? new Set()).add(path));
	}
	const changedBy = new Map<string, number>();
	for (const shared of others.values()) for (const path of shared) changedBy.set(path, (changedBy.get(path) ?? 0) + 1);
	const weight = (path: string) => 1 / (changedBy.get(path) ?? 1);
	const best = [...others].map(([session_id, shared]) => ({ session_id, files: [...shared].sort((a, b) => weight(b) - weight(a)), score: [...shared].reduce((sum, path) => sum + weight(path), 0) }))
		.sort((a, b) => b.score - a.score).slice(0, limit); // sort keeps the order of equals: the latest first
	const about = new Map((await sql`SELECT session_id, machine, client, first_ts, last_ts, left(coalesce(title, first_prompt), 240) AS first_prompt FROM xm.sessions
		WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(best.map((b) => b.session_id))}::text::jsonb)))`).map((s) => [s.session_id, s]));
	return json(200, { session: session.session_id, project: session.project, files_changed: mine.size, total: others.size, truncated: pool.length === CHANGE_POOL,
		sessions: best.map(({ session_id, files }) => ({ ...about.get(session_id), session_id, files_shared: files.length, files: files.slice(0, RELATED_FILES) })) });
}

const MAX_COMMAND = 2000;

/** The shell commands that an AI ran, each one once, the latest or the most often run first. */
async function commands(sql: Db, url: URL): Promise<Response> {
	const wanted = wordFilter(url), found = await newestOf(sql, url, SHELL_TOOLS, null);
	if (!found) return NO_SESSION();
	const { rows, limit, ...about } = found, all = counted(rows, about.sort, (row) => [shellCommand(row.text)].filter((c): c is string => c !== null && wanted(c)));
	return json(200, { ...about, total: all.length, truncated: rows.length === CHANGE_POOL,
		commands: all.slice(0, limit).map((c) => ({ command: c.thing.length > MAX_COMMAND ? `${c.thing.slice(0, MAX_COMMAND)}…` : c.thing, project: c.row.project, runs: c.times, ...latest(c) })) });
}

/** The web addresses in prompts, replies and tool calls, each one once, the latest or the most frequent first. */
async function links(sql: Db, url: URL): Promise<Response> {
	const wanted = wordFilter(url), found = await newestOf(sql, url, null, "://");
	if (!found) return NO_SESSION();
	const { rows, limit, ...about } = found, all = counted(rows, about.sort, (row) => webAddresses(row.text).filter(wanted));
	return json(200, { ...about, total: all.length, truncated: rows.length === CHANGE_POOL,
		links: all.slice(0, limit).map((l) => ({ url: l.thing, project: l.row.project, times: l.times, ...latest(l) })) });
}

/** The blocks of code in the replies of the AI. */
async function code(sql: Db, url: URL): Promise<Response> {
	const given = optional(url.searchParams.get("language"), "language"), language = given === null ? null : languageOf(given);
	const wanted = wordFilter(url), found = await newestOf(sql, url, null, "```", "reply");
	if (!found) return NO_SESSION();
	const { rows, limit, ...about } = found, all = counted(rows, about.sort, (row) => codeBlocks(row.text)
		.filter((b) => (language === null || b.language === language) && wanted(b.code)).map((b) => JSON.stringify([b.language, b.code])));
	return json(200, { ...about, language, total: all.length, truncated: rows.length === CHANGE_POOL, blocks: all.slice(0, limit).map((b) => {
		const [name, text] = JSON.parse(b.thing);
		return { language: name, code: text, project: b.row.project, times: b.times, ...latest(b) };
	}) });
}

const CLIPPED = 600;
/** Fewer characters could name a session by accident. */
const MIN_PREFIX = 4;

/** The session with this id, or the only one whose id starts with it. */
async function findSession(sql: Query, id: string) {
	const [exact] = await sql`SELECT * FROM xm.sessions WHERE session_id = ${id}`;
	if (exact || id.length < MIN_PREFIX) return exact;
	const found = await sql`SELECT * FROM xm.sessions WHERE starts_with(session_id, ${id}) ORDER BY last_ts DESC LIMIT 2`;
	if (found.length > 1) throw new BadRequest(`several sessions have an id that starts with ${id}: give more of it`);
	return found[0];
}

/** The newest events of a project or of all, the oldest of them first, as a log has it. */
async function events(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const kind = kindOf(param("kind")), since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until"), full = param("full") === "true", limit = clampLimit(param("limit"), 20, 500);
	const rows = await sql`SELECT uuid, session_id, ts, kind, tool, left(text, ${full ? FULL : CLIPPED}::int) AS text, project, machine, client FROM xm.events
		WHERE (${project}::text IS NULL OR project = ${project}) AND (${machine}::text IS NULL OR machine = ${machine})
		  AND (${client}::text IS NULL OR lower(client) = lower(${client})) AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz) AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
		  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
		  AND NOT (coalesce(tool, '') IN (SELECT jsonb_array_elements_text(${ABOUT}::text::jsonb)) AND (starts_with(uuid, 'title:') OR starts_with(uuid, 'tag:')))
		ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT ${limit}`;
	return json(200, { project, ...(tag === null ? {} : { tag }), ...(until === null ? {} : { until }), ...(full ? { full } : {}), events: rows.reverse() });
}

/** Longer than any text that the clients send. Only an import can hold a longer one. */
const FULL = 50_000;

/**
 * One session's events, a page at a time. next_offset is null on the last page. `around` names an event instead of the
 * session: the page then lies around that event, whose text is not clipped.
 */
async function session(sql: Db, url: URL): Promise<Response> {
	const around = url.searchParams.get("around")?.trim() || null;
	const [hit] = around === null ? [] : await sql`SELECT session_id FROM xm.events WHERE uuid = ${around}`;
	if (around !== null && !hit) return json(404, { error: "event not found" });
	const given = url.searchParams.get("id")?.trim() || hit?.session_id;
	if (!given) return json(400, { error: "id or around is required" });
	if (hit && hit.session_id !== given) throw new BadRequest("around is an event of another session: leave out id");
	const rawFull = url.searchParams.get("full") ?? "false";
	if (rawFull !== "true" && rawFull !== "false") throw new BadRequest("full must be true or false");
	const full = rawFull === "true";
	// Every text in full: smaller pages, so that one answer stays small enough.
	const limit = clampLimit(url.searchParams.get("limit"), around === null ? 200 : 21, full ? 200 : 1000);
	const rawOffset = url.searchParams.get("offset") ?? "0";
	if (!/^\d{1,9}$/.test(rawOffset)) throw new BadRequest("offset must be a whole number, 0 or more");
	if (around !== null && Number(rawOffset) > 0) throw new BadRequest("around and offset cannot be combined: to read on, pass id and offset");
	const kind = kindOf(url.searchParams.get("kind"));
	if (around !== null && kind !== null) throw new BadRequest("around and kind cannot be combined");
	// Only what an edit tool did: to every file, or to those whose path ends so.
	const changed = optional(url.searchParams.get("changed"), "changed"), file = changed === null || changed === "*" ? null : cleanPath(changed);
	if (around !== null && changed !== null) throw new BadRequest("around and changed cannot be combined");
	if (file !== null && (file === "" || file.length > 1000)) throw new BadRequest("changed must be a file name or path, such as src/main.ts, or *");
	const tools = changed === null ? null : JSON.stringify(EDIT_TOOLS), pattern = file && editPattern(file);
	const meta = await findSession(sql, given);
	if (!meta) return json(404, { error: "session not found" });
	const id: string = meta.session_id;
	const [{ total }] = await sql`SELECT count(*)::int AS total FROM xm.events
		WHERE session_id = ${id} AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${tools}::text IS NULL OR (kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${tools}::text::jsonb)))) AND (${pattern}::text IS NULL OR text ~* ${pattern})`;
	// Blocks of one reply share a time and differ by ":<n>": length first keeps :2 before :10.
	const offset = around === null ? Number(rawOffset) : Math.max(0, (await sql`SELECT count(*)::int AS before FROM xm.events e
		JOIN xm.events a ON a.uuid = ${around} AND a.session_id = e.session_id
		WHERE e.session_id = ${id} AND (e.ts, length(e.uuid), e.uuid) < (a.ts, length(a.uuid), a.uuid)`)[0].before - Math.floor(limit / 2));
	const events = await sql`SELECT uuid, ts, kind, tool, left(text, CASE WHEN ${full}::boolean OR uuid = ${around} THEN ${FULL}::int ELSE ${CLIPPED}::int END) AS text,
			length(text) AS length FROM xm.events
		WHERE session_id = ${id} AND (${kind}::text IS NULL OR kind = ${kind})
		  AND (${tools}::text IS NULL OR (kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${tools}::text::jsonb)))) AND (${pattern}::text IS NULL OR text ~* ${pattern})
		ORDER BY ts, length(uuid), uuid LIMIT ${limit} OFFSET ${offset}`;
	const end = offset + events.length;
	const [{ tags }] = await sql`SELECT coalesce(json_agg(text ORDER BY text), '[]') AS tags FROM xm.events WHERE session_id = ${id} AND tool = 'session_tag'`;
	return json(200, { session: { ...meta, first_prompt: meta.title ?? meta.first_prompt, tags, tokens: await sessionTokens(sql, id) }, total, offset, next_offset: events.length > 0 && end < total ? end : null, events });
}

/** Removes a session for good, and remembers its id so that a later ingest of its transcript stores nothing. */
async function deleteSession(sql: Db, url: URL): Promise<Response> {
	const id = url.searchParams.get("id")?.trim();
	if (!id) return json(400, { error: "id is required" });
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await tx`DELETE FROM xm.sessions WHERE session_id = ${id} RETURNING session_id`;
		if (found.length === 0) return json(404, { error: "session not found" });
		const events = await tx`DELETE FROM xm.events WHERE session_id = ${id} RETURNING uuid`;
		await tx`INSERT INTO xm.deleted_sessions (session_id) VALUES (${id}) ON CONFLICT DO NOTHING`;
		await tx`UPDATE xm.settings SET value = value - ${id}::text WHERE key = 'pinned_sessions'`;
		return json(200, { deleted: id, events: events.length });
	});
}

/** Lets deleted sessions be stored again. Their events come from a backup, through /x/ingest. */
async function undelete(sql: Db, request: Request): Promise<Response> {
	const { sessions } = await objectBody(request);
	if (!Array.isArray(sessions) || sessions.length === 0 || sessions.length > 100_000 || sessions.some((id) => typeof id !== "string" || !id)) throw new BadRequest("sessions must be a list of ids");
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const allowed = await tx`DELETE FROM xm.deleted_sessions WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(sessions)}::text::jsonb))) RETURNING session_id`;
		return json(200, { sessions: allowed.length });
	});
}

/** Removes every session with a tag, of every project or of one, also the pinned ones and notes. A route of its own, so that an older memory refuses it. */
async function deleteTag(sql: Db, url: URL): Promise<Response> {
	const tag = oneTag(required(url, "tag"))!, project = optional(url.searchParams.get("project"), "project"), dry_run = dryRun(url);
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found: { session_id: string; project: string; events: number }[] = await tx`SELECT session_id, project, (SELECT count(*)::int FROM xm.events e WHERE e.session_id = s.session_id) AS events FROM xm.sessions s
			WHERE (${project}::text IS NULL OR project = ${project}) AND EXISTS (SELECT 1 FROM xm.events e WHERE e.session_id = s.session_id AND e.tool = 'session_tag' AND e.text = ${tag})`;
		if (found.length === 0) return json(404, { error: "tag not found" });
		if (!dry_run) {
			const ids = JSON.stringify(found.map((s) => s.session_id));
			await tx`INSERT INTO xm.deleted_sessions (session_id) SELECT jsonb_array_elements_text(${ids}::text::jsonb) ON CONFLICT DO NOTHING`;
			await tx`UPDATE xm.settings SET value = value - ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)) WHERE key = 'pinned_sessions'`;
			await tx`DELETE FROM xm.events WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)))`;
			await tx`DELETE FROM xm.sessions WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)))`;
		}
		return json(200, { tag, project, sessions: found.length, events: found.reduce((n, s) => n + s.events, 0), projects: [...new Set(found.map((s) => s.project))].sort(), dry_run });
	});
}

const required = (url: URL, name: string): string => {
	const value = optional(url.searchParams.get(name), name);
	if (value === null) throw new BadRequest(`${name} is required`);
	return value;
};

/** `dry_run=true` only counts. Anything else than true or false is refused: a typing mistake must not delete. */
function dryRun(url: URL): boolean {
	const raw = url.searchParams.get("dry_run") ?? "false";
	if (raw !== "true" && raw !== "false") throw new BadRequest("dry_run must be true or false");
	return raw === "true";
}

/** Removes one list of a project, with its finished items. */
async function deleteList(sql: Db, url: URL): Promise<Response> {
	const project = await projectParam(sql, url.searchParams.get("project"), url.searchParams.get("cwd")), list = required(url, "list");
	if (project === null) throw new BadRequest("project is required");
	const dry_run = dryRun(url);
	const [{ entries }] = dry_run
		? await sql`SELECT count(*)::int AS entries FROM xm.work_state WHERE project = ${project} AND list_name = ${list}`
		: await sql`WITH gone AS (DELETE FROM xm.work_state WHERE project = ${project} AND list_name = ${list} RETURNING 1) SELECT count(*)::int AS entries FROM gone`;
	return entries === 0 ? json(404, { error: "list not found" }) : json(200, { project, list, entries, dry_run });
}

/**
 * Removes every session that began in a project, and its lists. A session that began elsewhere stays, also when part of
 * it ran in this project: `other_sessions` names these, to be deleted one by one.
 */
async function deleteProject(sql: Db, url: URL): Promise<Response> {
	const project = required(url, "project"), dry_run = dryRun(url);
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const [counts] = await tx`SELECT (SELECT count(*)::int FROM xm.sessions WHERE project = ${project}) AS sessions,
			(SELECT count(*)::int FROM xm.events e JOIN xm.sessions s USING (session_id) WHERE s.project = ${project}) AS events,
			(SELECT count(*)::int FROM xm.work_state WHERE project = ${project}) AS list_entries`;
		const others = await tx`SELECT DISTINCT e.session_id FROM xm.events e JOIN xm.sessions s USING (session_id)
			WHERE e.project = ${project} AND s.project <> ${project} ORDER BY 1`;
		if (counts.sessions + counts.list_entries + others.length === 0) return json(404, { error: "project not found" });
		if (!dry_run) {
			await tx`INSERT INTO xm.deleted_sessions (session_id) SELECT session_id FROM xm.sessions WHERE project = ${project} ON CONFLICT DO NOTHING`;
			await tx`UPDATE xm.settings SET value = value - ARRAY(SELECT session_id FROM xm.sessions WHERE project = ${project}) WHERE key = 'pinned_sessions'`;
			await tx`DELETE FROM xm.events WHERE session_id IN (SELECT session_id FROM xm.sessions WHERE project = ${project})`;
			await tx`DELETE FROM xm.sessions WHERE project = ${project}`;
			await tx`DELETE FROM xm.work_state WHERE project = ${project}`;
			const rules = await projectTags(tx);
			if (rules.some((r) => r.project === project)) await saveProjectTags(tx, rules.filter((r) => r.project !== project));
		}
		return json(200, { project, ...counts, other_sessions: others.map((r: { session_id: string }) => r.session_id), dry_run });
	});
}

/**
 * Removes the sessions whose last event is older than `before`, of one project or, with `*`, of all. Pinned sessions stay:
 * someone chose to keep them. So do notes, which a person wrote to keep, unless `client` asks for them, and lists, which have no age of their own.
 */
async function removeOld(sql: Db, { project = "*", before, machine = null, client = null, dry_run = false }: { project?: string; before: string; machine?: string | null; client?: string | null; dry_run?: boolean }) {
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const old: { session_id: string; pinned: boolean; note: boolean; events: number }[] = await tx`SELECT session_id, events, client IS NOT DISTINCT FROM 'note' AS note, EXISTS (SELECT 1 FROM xm.settings WHERE key = 'pinned_sessions' AND value ? session_id)
				AND NOT EXISTS (SELECT 1 FROM xm.settings WHERE key = 'pin_ends' AND (value ->> session_id)::timestamptz <= now()) AS pinned
			FROM xm.sessions WHERE last_ts < ${before}::timestamptz
			  AND (${project} = '*' OR project = ${project})
			  AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))`;
		const notesToo = client?.toLowerCase() === "note", notes = old.filter((s) => s.note && !s.pinned && !notesToo).length;
		const gone = old.filter((s) => !s.pinned && (notesToo || !s.note)), ids = JSON.stringify(gone.map((s) => s.session_id));
		if (!dry_run && gone.length > 0) {
			await tx`INSERT INTO xm.deleted_sessions (session_id) SELECT jsonb_array_elements_text(${ids}::text::jsonb) ON CONFLICT DO NOTHING`;
			await tx`DELETE FROM xm.events WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)))`;
			await tx`DELETE FROM xm.sessions WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${ids}::text::jsonb)))`;
		}
		return { project: project === "*" ? null : project, before, sessions: gone.length, events: gone.reduce((n, s) => n + s.events, 0), pinned: old.length - gone.length - notes, notes, dry_run };
	});
}

const deleteOld = async (sql: Db, url: URL): Promise<Response> => json(200, await removeOld(sql, { project: required(url, "project"), before: parseTime(required(url, "before"), "before")!, dry_run: dryRun(url),
	machine: optional(url.searchParams.get("machine"), "machine"), client: optional(url.searchParams.get("client"), "client") }));

async function keepDays(sql: Db): Promise<number | null> {
	const [row] = await sql`SELECT value FROM xm.settings WHERE key = 'keep_days'`;
	return typeof row?.value === "number" ? row.value : null;
}

/** Deletes what is older than the time that the owner chose to keep. Does nothing until they chose one. */
export async function removeExpired(sql: Db, now = Date.now()) {
	const days = await keepDays(sql);
	return days === null ? null : removeOld(sql, { before: new Date(now - days * UNIT_MS.d).toISOString() });
}

/** GET: for how many days sessions are kept, or null for ever. POST: sets it, and deletes older ones now and from then on. */
async function keep(sql: Db, request: Request): Promise<Response> {
	if (request.method === "GET") return json(200, { days: await keepDays(sql) });
	const { days } = await objectBody(request);
	if (days !== null && !(Number.isInteger(days) && (days as number) >= 1 && (days as number) <= 36_500)) throw new BadRequest("days must be a whole number from 1 to 36500, or null to keep everything");
	if (days === null) await sql`DELETE FROM xm.settings WHERE key = 'keep_days'`;
	else await sql`INSERT INTO xm.settings (key, value) VALUES ('keep_days', ${JSON.stringify(days)}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
	return json(200, { days, deleted: await removeExpired(sql) });
}

const REDACT_BATCH = 2000;

/**
 * Applies redact() to text stored before it existed, one batch of events per call: pass `next` back as `after` until it
 * is null. List entries go with the first batch. Only counts unless dry_run is false. With `text`, removes that text and
 * nothing else.
 */
async function redactStored(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const after = optional(body.after, "after");
	if (body.dry_run !== undefined && typeof body.dry_run !== "boolean") throw new BadRequest("dry_run must be true or false");
	const write = body.dry_run === false, chosen = body.text;
	if (chosen !== undefined && (typeof chosen !== "string" || chosen.trim().length < 4 || chosen.length > 20_000)) throw new BadRequest("text must have 4 to 20,000 characters");
	const cut = typeof chosen === "string" ? textRemover(chosen) : redact;
	return sql.begin(async (tx) => {
		const rows: { uuid: string; session_id: string; text: string }[] = await tx`SELECT uuid, session_id, text FROM xm.events
			WHERE ${after}::text IS NULL OR uuid > ${after} ORDER BY uuid LIMIT ${REDACT_BATCH}`;
		const events = rows.map((r) => ({ ...r, cleaned: cut(r.text) })).filter((r) => r.cleaned !== r.text);
		const entries: { id: string; fields: Record<string, unknown> }[] = after === null ? await tx`SELECT id::text, fields FROM xm.work_state` : [];
		const lists = entries.map((e) => ({ id: e.id, before: JSON.stringify(e.fields),
			fields: Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, typeof v === "string" ? cut(v) : v])) }))
			.filter((e) => JSON.stringify(e.fields) !== e.before);
		if (write && events.length > 0) {
			await tx`UPDATE xm.events e SET text = r.cleaned
				FROM jsonb_to_recordset(${JSON.stringify(events.map(({ uuid, cleaned }) => ({ uuid, cleaned })))}::text::jsonb) AS r(uuid text, cleaned text)
				WHERE e.uuid = r.uuid`;
			// Session rows hold cut copies of these texts. Copy them again: a secret cut in half would not be recognized.
			await tx`UPDATE xm.sessions s SET
				first_prompt = (SELECT left(text, 2000) FROM xm.events e WHERE e.session_id = s.session_id AND kind = 'prompt' ORDER BY ts, length(uuid), uuid LIMIT 1),
				last_reply = (SELECT left(text, 4000) FROM xm.events e WHERE e.session_id = s.session_id AND kind = 'reply' ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT 1),
				title = (SELECT text FROM xm.events e WHERE e.session_id = s.session_id AND tool = ${NAME_TOOL} AND starts_with(uuid, 'title:') LIMIT 1)
				WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(events.map((e) => e.session_id))])}::text::jsonb)))`;
		}
		if (write && lists.length > 0) {
			await tx`UPDATE xm.work_state w SET fields = r.fields
				FROM jsonb_to_recordset(${JSON.stringify(lists.map(({ id, fields }) => ({ id, fields })))}::text::jsonb) AS r(id bigint, fields jsonb)
				WHERE w.id = r.id`;
		}
		return json(200, { dry_run: !write, scanned: rows.length, events: events.length, list_entries: lists.length, chosen: chosen !== undefined,
			next: rows.length === REDACT_BATCH ? rows[rows.length - 1].uuid : null });
	});
}

/** A session that is still at work has no last reply yet: it counts as unfinished once it is quiet for so long. */
const QUIET = "10 minutes";

/** Sessions active in a time range, newest first: "what was done yesterday". `unfinished` keeps those that stopped before a last reply. */
async function sessions(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client");
	const since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until");
	const limit = clampLimit(url.searchParams.get("limit"), 20, 100), offset = Number(param("offset") ?? 0);
	if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequest("offset must be a whole number, 0 or more");
	const tag = oneTag(param("tag"));
	const ended = param("unfinished") ?? "false";
	if (ended !== "true" && ended !== "false") throw new BadRequest("unfinished must be true or false");
	const unfinished = ended === "true", bare = param("untagged") ?? "false", untagged = bare === "true";
	if (bare !== "true" && bare !== "false") throw new BadRequest("untagged must be true or false");
	if (untagged && tag !== null) throw new BadRequest("give tag or untagged, not both");
	const query = param("query"), words = JSON.stringify((query ?? "").toLowerCase().split(/\s+/).filter(Boolean));
	const rows = await sql`SELECT session_id, project, machine, account, client, first_ts, last_ts, events,
			left(coalesce(title, first_prompt), 240) AS first_prompt, left(last_reply, 400) AS last_reply,
			(SELECT coalesce(json_agg(text ORDER BY text), '[]') FROM xm.events e WHERE e.session_id = s.session_id AND e.tool = 'session_tag') AS tags
		FROM xm.sessions s
		WHERE first_prompt IS NOT NULL
		  AND (${tag}::text IS NULL OR EXISTS (SELECT 1 FROM xm.events e WHERE e.session_id = s.session_id AND e.tool = 'session_tag' AND e.text = ${tag}))
		  AND (${project}::text IS NULL OR project = ${project})
		  AND (${machine}::text IS NULL OR machine = ${machine})
		  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
		  AND (${since}::timestamptz IS NULL OR last_ts >= ${since}::timestamptz)
		  AND (${until}::timestamptz IS NULL OR first_ts < ${until}::timestamptz)
		  AND (${query}::text IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${words}::text::jsonb) AS w(word) WHERE strpos(lower(concat_ws(' ', title, first_prompt)), word) = 0))
		  AND (NOT ${untagged}::boolean OR NOT EXISTS (SELECT 1 FROM xm.events e WHERE e.session_id = s.session_id AND e.tool = 'session_tag'))
		  AND (NOT ${unfinished}::boolean OR (client IS DISTINCT FROM 'note' AND last_ts < now() - ${QUIET}::interval
		    AND (SELECT e.kind FROM xm.events e WHERE e.session_id = s.session_id AND NOT (coalesce(e.tool, '') IN (SELECT jsonb_array_elements_text(${ABOUT}::text::jsonb)) AND (starts_with(e.uuid, 'title:') OR starts_with(e.uuid, 'tag:')))
		      ORDER BY e.ts DESC, length(e.uuid) DESC, e.uuid DESC LIMIT 1) <> 'reply'))
		ORDER BY last_ts DESC, session_id LIMIT ${limit + 1} OFFSET ${offset}`;
	return json(200, { ...(query === null ? {} : { query }), ...(unfinished ? { unfinished } : {}), ...(untagged ? { untagged } : {}), ...(tag === null ? {} : { tag }), sessions: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null });
}

/** A time zone by its name. Only names: Postgres and JavaScript read the sign of an offset such as +08 in opposite ways. */
function timeZone(name: string | null): string | null {
	if (name === null) return null;
	let known = /^[A-Za-z][\w+/-]*$/.test(name);
	try { new Intl.DateTimeFormat("en", { timeZone: name }); } catch { known = false; }
	if (!known) throw new BadRequest("timezone must be a name such as Asia/Jakarta or UTC");
	return name;
}

/** So many days, the newest first. `day_count` counts them all. */
const STATS_DAYS = 31;

/** Counts per project, machine, AI tool and tool call since a time (default 7 days), for one project or all. */
async function stats(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = param("project"), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since") ?? "7d", "since"), until = parseTime(param("until"), "until");
	// Days are counted only for who says where they start.
	const zone = timeZone(param("timezone"));
	// Counted once per session and tool first: far fewer rows than events, so a long time stays fast.
	const [row] = await sql`WITH e AS MATERIALIZED (
			SELECT session_id, kind, tool, project, machine, client,
				CASE WHEN ${zone}::text IS NOT NULL THEN to_char(ts AT TIME ZONE coalesce(${zone}::text, 'UTC'), 'YYYY-MM-DD') END AS day, count(*) AS n, max(ts) AS ts FROM xm.events
			WHERE ts >= ${since}::timestamptz AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			  AND (${project}::text IS NULL OR project = ${project})
			  AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			  AND NOT (coalesce(tool, '') IN (SELECT jsonb_array_elements_text(${ABOUT}::text::jsonb)) AND (starts_with(uuid, 'title:') OR starts_with(uuid, 'tag:')))
			GROUP BY 1, 2, 3, 4, 5, 6, 7)
		SELECT
			(SELECT json_build_object('events', coalesce(sum(n), 0), 'sessions', count(DISTINCT session_id),
				'prompts', coalesce(sum(n) FILTER (WHERE kind = 'prompt'), 0), 'newest', max(ts)) FROM e) AS totals,
			(SELECT coalesce(json_agg(p), '[]') FROM (SELECT project, count(DISTINCT session_id) AS sessions, sum(n) AS events
				FROM e GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 20) p) AS projects,
			(SELECT coalesce(json_agg(m), '[]') FROM (SELECT machine, count(DISTINCT session_id) AS sessions, sum(n) AS events
				FROM e GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 20) m) AS machines,
			(SELECT coalesce(json_agg(c), '[]') FROM (SELECT lower(client) AS client, count(DISTINCT session_id) AS sessions, sum(n) AS events
				FROM e WHERE client IS NOT NULL GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 20) c) AS clients,
			(SELECT coalesce(json_agg(t), '[]') FROM (SELECT tool, sum(n) AS calls
				FROM e WHERE tool IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 20) t) AS tools,
			(SELECT coalesce(json_agg(d), '[]') FROM (SELECT day, count(DISTINCT session_id) AS sessions, coalesce(sum(n) FILTER (WHERE kind = 'prompt'), 0) AS prompts, sum(n) AS events
				FROM e WHERE day IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT ${STATS_DAYS}) d) AS days,
			(SELECT count(DISTINCT day)::int FROM e) AS day_count`;
	const { days, day_count, ...counts } = row;
	const [{ bytes }] = await sql`SELECT pg_database_size(current_database())::float8 AS bytes`;
	return json(200, { since, until, project, ...(tag === null ? {} : { tag }), ...counts, database_bytes: bytes, ...(zone === null ? {} : { timezone: zone, days, day_count }) });
}

const RECAP_LIMIT = 1000;
/** So many paths per day and session, the latest change first. `files_changed` counts them all. */
const RECAP_FILES = 10;

/** What takes the space. Of each text its size as it is stored, which is compressed when it is long: that is known without reading the text. */
async function space(sql: Db, url: URL): Promise<Response> {
	const limit = clampLimit(url.searchParams.get("limit"), 10, 100);
	const [row] = await sql`WITH e AS MATERIALIZED (SELECT session_id, project, lower(client) AS client, kind, sum(pg_column_size(text))::float8 AS bytes, max(ts) AS ts FROM xm.events GROUP BY 1, 2, 3, 4)
		SELECT pg_database_size(current_database())::float8 AS database_bytes, (SELECT coalesce(sum(bytes), 0) FROM e) AS text_bytes,
			(SELECT coalesce(json_agg(p), '[]') FROM (SELECT project, sum(bytes) AS bytes, count(DISTINCT session_id) AS sessions FROM e GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}) p) AS projects,
			(SELECT coalesce(json_agg(c), '[]') FROM (SELECT client, sum(bytes) AS bytes, count(DISTINCT session_id) AS sessions FROM e GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}) c) AS clients,
			(SELECT coalesce(json_agg(k), '[]') FROM (SELECT kind, sum(bytes) AS bytes FROM e GROUP BY 1 ORDER BY 2 DESC, 1) k) AS kinds,
			(SELECT coalesce(json_agg(l), '[]') FROM (SELECT t.session_id, s.project, s.last_ts, t.bytes, left(coalesce(s.title, s.first_prompt), 240) AS first_prompt
				FROM (SELECT session_id, sum(bytes) AS bytes FROM e GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}) t JOIN xm.sessions s USING (session_id) ORDER BY t.bytes DESC, 1) l) AS largest`;
	return json(200, row);
}

/** A longer time without an event is a pause. */
const MAX_SESSIONS_SHOWN = 100, PAUSE_MINUTES = 15, MAX_PAUSE_MINUTES = 240;

/** How long was worked per day and project: the time between events that follow each other, without the pauses. Sessions at the same time count once. */
/** In which days, weeks or months something came up. The time from the first match to the last one chooses which. */
async function when(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const query = param("query")?.slice(0, MAX_QUERY).trimEnd();
	if (!query) throw new BadRequest("query is required");
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag")), kind = kindOf(param("kind"));
	const since = parseTime(param("since"), "since"), until = parseTime(param("until"), "until"), zone = timeZone(param("timezone")) ?? "UTC";
	const unspaced = unspacedQuery(query);
	// The index cannot find a part of a run of letters without spaces, so there every text is looked through.
	const found = unspaced ? null : await sql`SELECT regexp_replace(websearch_to_tsquery('simple', ${toWebQuery(query)})::text, ${STAR_END}, ${BEGINS}, 'g') AS terms`;
	const terms: string | null = found?.[0]?.terms ?? null, wants = JSON.stringify(unspaced ?? []), rough = unspaced ? roughly(unspaced) : '["%"]';
	const [row] = await sql`WITH hit AS MATERIALIZED (
			SELECT session_id, project, ts, (ts AT TIME ZONE ${zone})::timestamp AS at FROM xm.events e
			WHERE CASE WHEN ${terms}::text IS NULL THEN text LIKE ANY (ARRAY(SELECT jsonb_array_elements_text(${rough}::text::jsonb))) AND EXISTS (SELECT 1 FROM jsonb_to_recordset(${wants}::text::jsonb) AS g(web text, has jsonb, "not" jsonb)
				WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(g.has) w WHERE strpos(lower(e.text), w) = 0)
				  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(g."not") w WHERE strpos(lower(e.text), w) > 0)
				  AND (g.web = '' OR e.fts @@ regexp_replace(websearch_to_tsquery('simple', g.web)::text, ${STAR_END}, ${BEGINS}, 'g')::tsquery)) ELSE true END
			  AND (${terms}::text IS NULL OR fts @@ ${terms}::text::tsquery)
			  AND (${project}::text IS NULL OR project = ${project}) AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client})) AND (${kind}::text IS NULL OR kind = ${kind})
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			  AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz) AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)),
		span AS (SELECT CASE WHEN max(at) - min(at) < interval '15 days' THEN 'day' WHEN max(at) - min(at) < interval '120 days' THEN 'week' ELSE 'month' END AS unit FROM hit),
		part AS (SELECT to_char(date_trunc(unit, at), 'YYYY-MM-DD') AS start, count(*)::int AS matches, count(DISTINCT session_id)::int AS sessions FROM hit, span GROUP BY 1),
		named AS (SELECT project, count(*)::int AS matches, count(DISTINCT session_id)::int AS sessions FROM hit GROUP BY 1 ORDER BY 3 DESC, 2 DESC, 1 LIMIT 10)
		SELECT (SELECT unit FROM span) AS unit, (SELECT count(*)::int FROM hit) AS matches, (SELECT count(DISTINCT session_id)::int FROM hit) AS sessions,
			(SELECT json_build_object('ts', ts, 'session_id', session_id, 'project', project) FROM hit ORDER BY ts LIMIT 1) AS first,
			(SELECT json_build_object('ts', ts, 'session_id', session_id, 'project', project) FROM hit ORDER BY ts DESC LIMIT 1) AS last,
			coalesce((SELECT json_agg(part ORDER BY start) FROM part), '[]') AS periods, coalesce((SELECT json_agg(named) FROM named), '[]') AS projects`;
	return json(200, { query, project, timezone: zone, ...row });
}

async function tokens(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), tag = oneTag(param("tag"));
	const since = parseTime(param("since") ?? "7d", "since"), until = parseTime(param("until"), "until"), zone = timeZone(param("timezone")), per = param("per");
	if (per !== null && per !== "week" && per !== "month") throw new BadRequest("per must be week or month");
	return json(200, { since, until, project, timezone: zone ?? "UTC", ...await countTokens(sql, { per, project, tag, machine: param("machine"), client: param("client"), since, until, zone }) });
}

async function hours(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since") ?? "7d", "since"), until = parseTime(param("until"), "until");
	const zone = timeZone(param("timezone")) ?? "UTC";
	// Inside one stretch as long as a pause, every gap counts, so its first and last moment say as much as all its events. That leaves few rows to sort.
	const by = param("by");
	if (by !== null && !["tag", "client", "machine", "session"].includes(by)) throw new BadRequest("by must be tag, client, machine or session");
	const asked = param("pause"), minutes = asked === null ? PAUSE_MINUTES : Number(asked);
	if (asked !== null && (!/^\d{1,3}$/.test(asked) || minutes < 1 || minutes > MAX_PAUSE_MINUTES)) throw new BadRequest(`pause must be a whole number of minutes from 1 to ${MAX_PAUSE_MINUTES}`);
	const pause = minutes * 60;
	const rows = await sql`WITH e AS MATERIALIZED (SELECT project, (ts AT TIME ZONE ${zone})::date AS day, floor(extract(epoch FROM ts) / ${pause}::int) AS part, session_id,
				min(ts) AS first, max(ts) AS last, count(*) FILTER (WHERE kind = 'prompt') AS prompts FROM xm.events
			WHERE ts >= ${since}::timestamptz AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			  AND client IS DISTINCT FROM 'note' AND coalesce(tool, '') NOT IN (SELECT jsonb_array_elements_text(${ABOUT}::text::jsonb))
			  AND (${project}::text IS NULL OR project = ${project}) AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			GROUP BY 1, 2, 3, 4),
		own AS (SELECT day, project, last - first AS inside, first - lag(last) OVER (PARTITION BY project ORDER BY first) AS gap
			FROM (SELECT day, project, part, min(first) AS first, max(last) AS last FROM e GROUP BY 1, 2, 3) p),
		every AS (SELECT day, last - first AS inside, first - lag(last) OVER (ORDER BY first) AS gap FROM (SELECT day, part, min(first) AS first, max(last) AS last FROM e GROUP BY 1, 2) p),
		worked AS (SELECT day, project, sum(inside + CASE WHEN gap <= ${pause}::int * interval '1 second' THEN gap ELSE interval '0' END) AS time FROM own GROUP BY 1, 2),
		together AS (SELECT day, sum(inside + CASE WHEN gap <= ${pause}::int * interval '1 second' THEN gap ELSE interval '0' END) AS time FROM every GROUP BY 1),
		counts AS (SELECT day, project, count(DISTINCT session_id)::int AS sessions, sum(prompts)::int AS prompts FROM e GROUP BY 1, 2)
		SELECT to_char(day, 'YYYY-MM-DD') AS day, project, sessions, prompts, round(extract(epoch FROM w.time))::int AS seconds, round(extract(epoch FROM t.time))::int AS together
		FROM counts JOIN worked w USING (day, project) JOIN together t USING (day) ORDER BY 1 DESC, seconds DESC, 2`;
	// Work with two tags counts for both, so these can add up to more than the whole.
	const groups = by === null ? [] : await sql`WITH e AS MATERIALIZED (SELECT session_id, client, machine, floor(extract(epoch FROM ts) / ${pause}::int) AS part, min(ts) AS first, max(ts) AS last, count(*) FILTER (WHERE kind = 'prompt') AS prompts FROM xm.events
			WHERE ts >= ${since}::timestamptz AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
			  AND client IS DISTINCT FROM 'note' AND coalesce(tool, '') NOT IN (SELECT jsonb_array_elements_text(${ABOUT}::text::jsonb))
			  AND (${project}::text IS NULL OR project = ${project}) AND (${machine}::text IS NULL OR machine = ${machine})
			  AND (${client}::text IS NULL OR lower(client) = lower(${client}))
			  AND (${tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
			GROUP BY 1, 2, 3, 4),
		tags AS (SELECT DISTINCT session_id, text AS tag FROM xm.events WHERE ${by}::text = 'tag' AND tool = 'session_tag'),
		named AS (SELECT CASE ${by}::text WHEN 'tag' THEN t.tag WHEN 'client' THEN e.client WHEN 'session' THEN e.session_id ELSE e.machine END AS name, e.* FROM e LEFT JOIN tags t USING (session_id)),
		parts AS (SELECT name, part, min(first) AS first, max(last) AS last FROM named GROUP BY 1, 2),
		steps AS (SELECT name, last - first AS inside, first - lag(last) OVER (PARTITION BY name ORDER BY first) AS gap FROM parts),
		worked AS (SELECT name, sum(inside + CASE WHEN gap <= ${pause}::int * interval '1 second' THEN gap ELSE interval '0' END) AS time FROM steps GROUP BY 1),
		counts AS (SELECT name, count(DISTINCT session_id)::int AS sessions, sum(prompts)::int AS prompts FROM named GROUP BY 1)
		SELECT w.name, round(extract(epoch FROM w.time))::int AS seconds, sessions, prompts FROM worked w JOIN counts c ON c.name IS NOT DISTINCT FROM w.name ORDER BY w.name IS NULL, seconds DESC, 1 LIMIT ${by === "session" ? MAX_SESSIONS_SHOWN : 10_000}`;
	const about = by !== "session" || groups.length === 0 ? [] : await sql`SELECT session_id, project, left(coalesce(title, first_prompt), 240) AS title FROM xm.sessions WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(groups.map((g: { name: string }) => g.name))}::text::jsonb)))`;
	const known = new Map(about.map((s: { session_id: string; project: string; title: string | null }) => [s.session_id, { project: s.project, title: s.title }]));
	const days = new Map<string, number>(), projects = new Map<string, number>();
	for (const r of rows) {
		days.set(r.day, r.together);
		projects.set(r.project, (projects.get(r.project) ?? 0) + r.seconds);
	}
	return json(200, { ...(tag === null ? {} : { tag }), ...(by === null ? {} : { by, groups: groups.map((g: { name: string }) => ({ ...g, ...known.get(g.name) })) }), since, until, timezone: zone, pause_minutes: minutes, seconds: [...days.values()].reduce((a, b) => a + b, 0),
		days: [...days].map(([day, seconds]) => ({ day, seconds })), projects: [...projects].map(([name, seconds]) => ({ project: name, seconds })).sort((a, b) => b.seconds - a.seconds),
		entries: rows.map(({ together: _, ...r }: Record<string, unknown>) => r) });
}

/** What was done on each day: one row per day and session, with the first prompt and the last reply of that day. */
async function recap(sql: Db, url: URL): Promise<Response> {
	const param = (name: string) => optional(url.searchParams.get(name), name);
	const project = await projectParam(sql, param("project"), param("cwd")), machine = param("machine"), client = param("client"), tag = oneTag(param("tag"));
	const since = parseTime(param("since") ?? "7d", "since"), until = parseTime(param("until"), "until");
	const zone = timeZone(param("timezone")) ?? "UTC";
	// The sessions narrow it down first: events have no index on time alone.
	const rows = await sql`SELECT to_char(e.ts AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day, e.project, e.session_id, s.machine, s.client,
			min(e.ts) AS first_ts, max(e.ts) AS last_ts, count(*)::int AS events, (count(*) FILTER (WHERE e.kind = 'prompt'))::int AS prompts,
			coalesce(min(s.title), (array_agg(left(e.text, 240) ORDER BY e.ts, length(e.uuid), e.uuid) FILTER (WHERE e.kind = 'prompt'))[1]) AS first_prompt,
			(array_agg(left(e.text, 400) ORDER BY e.ts DESC, length(e.uuid) DESC, e.uuid DESC) FILTER (WHERE e.kind = 'reply'))[1] AS last_reply
		FROM xm.sessions s JOIN xm.events e USING (session_id)
		WHERE s.last_ts >= ${since}::timestamptz AND e.ts >= ${since}::timestamptz
		  AND (${until}::timestamptz IS NULL OR (s.first_ts < ${until}::timestamptz AND e.ts < ${until}::timestamptz))
		  AND (${project}::text IS NULL OR e.project = ${project})
		  AND (${machine}::text IS NULL OR s.machine = ${machine})
		  AND (${client}::text IS NULL OR lower(s.client) = lower(${client}))
		  AND (${tag}::text IS NULL OR e.session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${tag}))
		GROUP BY 1, 2, 3, 4, 5 HAVING count(*) FILTER (WHERE e.kind = 'prompt') > 0
		ORDER BY 1 DESC, 2, 6, 3 LIMIT ${RECAP_LIMIT + 1}`;
	const entries: { day: string; project: string; session_id: string }[] = rows.slice(0, RECAP_LIMIT);
	const edits: { day: string; project: string; session_id: string; cwd: string | null; text: string }[] = await sql`SELECT to_char(ts AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day, project, session_id, cwd, text
		FROM xm.events
		WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(entries.map((e) => e.session_id))])}::text::jsonb)))
		  AND kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${JSON.stringify(EDIT_TOOLS)}::text::jsonb))
		  AND ts >= ${since}::timestamptz AND (${until}::timestamptz IS NULL OR ts < ${until}::timestamptz)
		ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT ${CHANGE_POOL}`;
	const keyOf = (e: { day: string; project: string; session_id: string }) => JSON.stringify([e.day, e.project, e.session_id]);
	const changed = new Map<string, Set<string>>();
	for (const edit of edits) {
		const key = keyOf(edit), paths = changed.get(key) ?? new Set();
		for (const path of editedPaths(edit.text)) paths.add(pathInProject(path, edit.cwd, edit.project));
		changed.set(key, paths);
	}
	return json(200, { ...(tag === null ? {} : { tag }), since, until, timezone: zone, truncated: rows.length > RECAP_LIMIT, files_truncated: edits.length === CHANGE_POOL, entries: entries.map((e) => {
		const paths = [...changed.get(keyOf(e)) ?? []];
		return { ...e, files_changed: paths.length, files: paths.slice(0, RECAP_FILES) };
	}) });
}

/** So many paths per session, and so many edits read for all sessions: this runs whenever a session of an AI tool starts. */
const CONTEXT_FILES = 10, CONTEXT_EDITS = 1000;

async function context(sql: Db, url: URL): Promise<Response> {
	const project = await projectParam(sql, url.searchParams.get("project"), url.searchParams.get("cwd"));
	if (!project) return json(400, { error: "project is required" });
	const limit = clampLimit(url.searchParams.get("limit"), 8, 30);
	// Imported files come by the hundred, and would leave no place for the recent work.
	const sessions = await sql`SELECT session_id, machine, account, client, first_ts, last_ts, left(coalesce(title, first_prompt), 240) AS first_prompt,
			left(last_reply, 400) AS last_reply, events
		FROM xm.sessions WHERE project = ${project} AND first_prompt IS NOT NULL AND session_id NOT LIKE 'note:file:%'
		ORDER BY last_ts DESC LIMIT ${limit}`;
	const edits: { session_id: string; cwd: string | null; project: string; text: string }[] = await sql`SELECT session_id, cwd, project, text FROM xm.events
		WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(sessions.map((s: { session_id: string }) => s.session_id))}::text::jsonb)))
		  AND kind = 'tool' AND lower(tool) IN (SELECT jsonb_array_elements_text(${JSON.stringify(EDIT_TOOLS)}::text::jsonb))
		ORDER BY ts DESC, length(uuid) DESC, uuid DESC LIMIT ${CONTEXT_EDITS}`;
	const changed = new Map<string, Set<string>>();
	for (const e of edits) {
		const paths = changed.get(e.session_id) ?? new Set();
		for (const path of editedPaths(e.text)) paths.add(pathInProject(path, e.cwd, e.project));
		changed.set(e.session_id, paths);
	}
	for (const s of sessions) Object.assign(s, { files_changed: changed.get(s.session_id)?.size ?? 0, files: [...changed.get(s.session_id) ?? []].slice(0, CONTEXT_FILES) });
	return json(200, { project, pinned: await pinnedSessions(sql, project), sessions, work_state: await openWorkState(sql, project, null, false) });
}

const isClosed = (status: unknown) => ["done", "dropped"].includes(String(status ?? "").toLowerCase());

interface ListEntry { project: string; list: string; state: Record<string, unknown>; items: Map<string, Record<string, unknown>>; updated: string }

/**
 * Lists are folded: latest value per key wins (null clears), items keyed by `task`, done/dropped closes.
 * Most recently updated list first.
 */
/** Without a project: the lists of all of them, each with its project. */
async function openWorkState(sql: Db, project: string | null, list: string | null, includeClosed: boolean) {
	const rows = await sql`SELECT project, list_name, fields, created_at FROM xm.work_state
		WHERE (${project}::text IS NULL OR project = ${project}) AND (${list}::text IS NULL OR list_name = ${list}) ORDER BY created_at, id`;
	const lists = new Map<string, ListEntry>();
	for (const r of rows as { project: string; list_name: string; fields: Record<string, unknown>; created_at: string }[]) {
		const key = JSON.stringify([r.project, r.list_name]);
		const entry: ListEntry = lists.get(key) ?? { project: r.project, list: r.list_name, state: {}, items: new Map(), updated: r.created_at };
		entry.updated = r.created_at;
		const task = typeof r.fields.task === "string" || typeof r.fields.task === "number" ? String(r.fields.task) : null;
		if (task !== null) {
			const item: Record<string, unknown> = { ...(entry.items.get(task) ?? {}), ...r.fields, updated: r.created_at };
			// An item that comes back is open again at once, so each time that it was done is kept here.
			if (String(r.fields.status).toLowerCase() === "done" && (item.done_at || stepOf(item.every))) item.done_at = [...(Array.isArray(item.done_at) ? item.done_at : []), r.created_at];
			entry.items.set(task, item);
		} else {
			for (const [k, v] of Object.entries(r.fields)) v === null ? delete entry.state[k] : (entry.state[k] = v);
		}
		lists.set(key, entry);
	}
	return [...lists.values()]
		.map((l) => {
			const items = [...l.items.values()];
			const open = items.filter((i) => !isClosed(i.status));
			// Open: an open item, or a list status that is not done/dropped; a to-do list without a status closes when its last item does.
			const isOpen = open.length > 0 || (!isClosed(l.state.status) && (items.length === 0 || l.state.status !== undefined));
			return { ...(project === null ? { project: l.project } : {}), list: l.list, state: l.state, updated: l.updated, items: includeClosed ? items : open, isOpen };
		})
		.filter((l) => includeClosed || l.isOpen)
		.sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime())
		.map(({ isOpen: _, ...l }) => l);
}

async function workState(sql: Db, request: Request, url: URL): Promise<Response> {
	if (request.method === "GET") {
		const project = await projectParam(sql, url.searchParams.get("project"), url.searchParams.get("cwd"));
		if (!project) return json(400, { error: "project is required" });
		const every = project === "*";
		const lists = await openWorkState(sql, every ? null : project, url.searchParams.get("list")?.trim() || null, url.searchParams.get("include_closed") === "true");
		return json(200, { project: every ? null : project, lists });
	}
	const body = await objectBody(request);
	const project = await projectParam(sql, body.project, body.cwd), list = optional(body.list, "list");
	const machine = optional(body.machine, "machine"), account = optional(body.account, "account");
	if (isPrivate(optional(body.from, "from") ?? optional(body.cwd, "cwd"), await privateFolders(sql))) throw new BadRequest("this folder is private, so its lists are not stored");
	if (project === "*") throw new BadRequest("project must name one project to change a list");
	const fields = body.fields as Record<string, unknown> | null | undefined;
	const valid = fields && typeof fields === "object" && !Array.isArray(fields) && Object.keys(fields).length > 0
		&& Object.values(fields).every((v) => v === null || ["string", "number", "boolean"].includes(typeof v));
	if (!project || !list || !valid) {
		return json(400, { error: "project, list and fields (string/number/boolean/null values) are required" });
	}
	const today = dayIn(body.today) ?? new Date().toISOString().slice(0, 10), { task } = fields, done = (typeof task === "string" || typeof task === "number") && String(fields.status).toLowerCase() === "done";
	const stored = (value: unknown) => (typeof value === "string" ? redact(clean(value) as string) : value);
	const known = done ? (await openWorkState(sql, project, list, true))[0]?.items.find((i) => String(i.task) === String(stored(task))) : undefined, next = done ? comesBack({ ...known, ...fields }, today) : null;
	const entries = next === null ? [fields] : next.fields ? [fields, { task, ...next.fields }] : [{ ...fields, status: "todo", due: next.due }];
	await sql.begin(async (tx: Query) => {
		for (const entry of entries) await tx`INSERT INTO xm.work_state (project, list_name, fields, machine, account)
			VALUES (${project}, ${list}, ${JSON.stringify(entry, (_k, v) => stored(v))}::text::jsonb, ${machine}, ${account?.slice(0, 320) ?? null})`;
	});
	return json(200, { project, ...(stepOf(fields.every) ? { every: fields.every } : {}), ...(next === null ? {} : { comes_back: next.due }), lists: await openWorkState(sql, project, list, false) });
}

/** Gives an item another text, in every entry about it, so that it keeps its status, its day and its place. */
async function renameTask(sql: Db, request: Request): Promise<Response> {
	const body = await objectBody(request);
	const project = await projectParam(sql, body.project, body.cwd), list = optional(body.list, "list"), task = optional(body.task, "task"), given = optional(body.to, "to");
	if (!project || project === "*" || !list || !task || !given?.trim()) throw new BadRequest("project, list, task and to are required, and project must name one project");
	const to = redact(clean(given.trim()) as string);
	const renamed = await sql.begin(async (tx: Query) => {
		const [{ known, taken }] = await tx`SELECT coalesce(bool_or(fields->>'task' = ${task}), false) AS known, coalesce(bool_or(fields->>'task' = ${to}), false) AS taken
			FROM xm.work_state WHERE project = ${project} AND list_name = ${list}`;
		if (known && taken && task !== to) throw new BadRequest(`list ${list} already has an item with that text`);
		if (known) await tx`UPDATE xm.work_state SET fields = jsonb_set(fields, '{task}', to_jsonb(${to}::text)) WHERE project = ${project} AND list_name = ${list} AND fields->>'task' = ${task}`;
		return known;
	});
	return renamed ? json(200, { project, task, to, lists: await openWorkState(sql, project, list, false) }) : json(404, { error: "item not found" });
}

/** Moves an item to another list of the project, or without an item gives the whole list another name, with every entry. */
async function moveInLists(sql: Db, request: Request): Promise<Response> {
	const body = await objectBody(request);
	const project = await projectParam(sql, body.project, body.cwd), list = optional(body.list, "list"), task = optional(body.task, "task"), given = optional(body.to, "to");
	if (!project || project === "*" || !list || !given?.trim()) throw new BadRequest("project, list and to are required, and project must name one project");
	const to = redact(clean(given.trim()) as string);
	if (to === list) throw new BadRequest(`to must name another list than ${list}`);
	const entries: number = await sql.begin(async (tx: Query) => {
		const [{ known, taken }] = await tx`SELECT coalesce(bool_or(list_name = ${list}), false) AS known, coalesce(bool_or(list_name = ${to}), false) AS taken
			FROM xm.work_state WHERE project = ${project} AND (${task}::text IS NULL OR fields->>'task' = ${task})`;
		if (known && taken) throw new BadRequest(task === null ? `list ${to} exists already` : `list ${to} already has an item with that text`);
		return known ? (await tx`UPDATE xm.work_state SET list_name = ${to} WHERE project = ${project} AND list_name = ${list} AND (${task}::text IS NULL OR fields->>'task' = ${task}) RETURNING 1`).length : 0;
	});
	return entries > 0 ? json(200, { project, list, to, ...(task === null ? {} : { task }), entries, lists: await openWorkState(sql, project, to, false) }) : json(404, { error: task === null ? "list not found" : "item not found" });
}

async function projectFolders(sql: Db): Promise<string[]> {
	const [row] = await sql`SELECT value FROM xm.settings WHERE key = 'project_folders'`;
	return row?.value ?? [];
}

async function privateFolders(sql: Db): Promise<string[]> {
	const [row] = await sql`SELECT value FROM xm.settings WHERE key = 'private_folders'`;
	return row?.value ?? [];
}

/** GET: the folders whose work is never stored, and the sessions that were stored from them before. POST: replaces the folders. */
async function privacy(sql: Db, request: Request): Promise<Response> {
	if (request.method === "POST") {
		const { folders } = await objectBody(request);
		const valid = Array.isArray(folders) && folders.length <= 100 && folders.every((f) => typeof f === "string" && privateFolder(f.startsWith("/") ? f : `/home/x/${f}`) === f);
		if (!valid) throw new BadRequest("folders must be a list of paths relative to the home folder, such as work/secret, or full paths outside it");
		await sql`INSERT INTO xm.settings (key, value) VALUES ('private_folders', ${JSON.stringify([...new Set(folders)])}::text::jsonb)
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
	}
	const folders = await privateFolders(sql);
	const rows: { session_id: string; cwd: string }[] = folders.length === 0 ? [] : await sql`SELECT session_id, cwd FROM xm.sessions WHERE cwd IS NOT NULL ORDER BY last_ts DESC, session_id`;
	return json(200, { folders, stored_sessions: rows.filter((r) => isPrivate(r.cwd, folders)).map((r) => r.session_id) });
}

/** GET: the folders that hold projects, and every project. POST: replaces the folders. `sort` then applies them. */
async function projects(sql: Db, request: Request): Promise<Response> {
	if (request.method === "POST") {
		const { folders } = await objectBody(request);
		const valid = Array.isArray(folders) && folders.length <= 100 && folders.every((f) => typeof f === "string" && projectFolder(`/home/x/${f}`) === f);
		if (!valid) throw new BadRequest("folders must be a list of paths relative to the home folder, such as work/clients");
		await sql`INSERT INTO xm.settings (key, value) VALUES ('project_folders', ${JSON.stringify([...new Set(folders)])}::text::jsonb)
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
	}
	const rows = await sql`SELECT project, count(*)::int AS sessions, max(last_ts) AS last_ts FROM xm.sessions GROUP BY project ORDER BY max(last_ts) DESC, project`;
	return json(200, { folders: await projectFolders(sql), projects: rows });
}

const MAX_PINS = 100;

/** Newest pin first, without those that have ended. A pin belongs to the project that its session has now. `until` is null for one without an end. */
async function pinnedSessions(sql: Db, project: string | null) {
	return sql`SELECT s.session_id, s.project, s.machine, s.client, s.first_ts, s.last_ts, s.events, coalesce(s.title, s.first_prompt) AS first_prompt, left(s.last_reply, 1000) AS last_reply, ends.until
		FROM xm.settings, jsonb_array_elements_text(value) WITH ORDINALITY AS p(session_id, n) JOIN xm.sessions s USING (session_id)
			LEFT JOIN (SELECT e.key AS session_id, e.value::timestamptz AS until FROM xm.settings t, jsonb_each_text(t.value) e WHERE t.key = 'pin_ends') ends USING (session_id)
		WHERE key = 'pinned_sessions' AND (ends.until IS NULL OR ends.until > now()) AND s.first_prompt IS NOT NULL AND (${project}::text IS NULL OR s.project = ${project}) ORDER BY p.n DESC`;
}

/** Sessions that every new session of their project gets to see. GET: all, or those of a project. POST: pins one, or takes its pin off. With `timed` the pin ends by itself. */
async function pins(sql: Db, request: Request, url: URL, timed = false): Promise<Response> {
	if (request.method === "GET") {
		const project = await projectParam(sql, url.searchParams.get("project"), url.searchParams.get("cwd"));
		return json(200, { project, pinned: await pinnedSessions(sql, project) });
	}
	const body = await objectBody(request), given = optional(body.id, "id"), pinned = body.pinned ?? true;
	if (given === null) throw new BadRequest("id is required");
	if (typeof pinned !== "boolean") throw new BadRequest("pinned must be true or false");
	const until = timed ? parseTime(body.until, "until") : null;
	if (timed && (until === null || Date.parse(until) <= Date.now())) throw new BadRequest("until must be a time in the future, such as 2030-01-31T09:00:00Z");
	return sql.begin(async (tx) => {
		// Not while a delete runs: its session must not be pinned again.
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await findSession(tx, given);
		if (!found) return json(404, { error: "session not found" });
		if (pinned && found.first_prompt === null) throw new BadRequest("this session has no prompt, so there is nothing to show");
		const id: string = found.session_id;
		const stored = await tx`SELECT key, value FROM xm.settings WHERE key IN ('pinned_sessions', 'pin_ends')`, of = (key: string) => stored.find((r: { key: string }) => r.key === key)?.value;
		const all: [string, string][] = Object.entries(of("pin_ends") ?? {}), ended = new Set(all.filter(([, end]) => Date.parse(end) <= Date.now()).map(([other]) => other));
		const others = ((of("pinned_sessions") ?? []) as string[]).filter((other) => other !== id && !ended.has(other));
		const ends = { ...Object.fromEntries(all.filter(([other]) => others.includes(other))), ...(until === null ? {} : { [id]: until }) };
		if (pinned && others.length >= MAX_PINS) throw new BadRequest(`at most ${MAX_PINS} sessions can be pinned: take a pin off first`);
		await tx`INSERT INTO xm.settings (key, value) VALUES ('pinned_sessions', ${JSON.stringify(pinned ? [...others, id] : others)}::text::jsonb)
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
		await tx`INSERT INTO xm.settings (key, value) VALUES ('pin_ends', ${JSON.stringify(ends)}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
		return json(200, { session_id: id, project: found.project, pinned, ...(until === null ? {} : { until }) });
	});
}

const SORT_BATCH = 5000;

/** Moves stored work to the project that its folder has now, one batch of events per call: pass `next` back as `after`. */
async function sortProjects(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const after = optional(body.after, "after");
	const folders = await projectFolders(sql);
	const moved = <T extends { project: string; cwd: string }>(rows: T[]) => rows.filter((r) => isAutomatic(r.project, r.cwd))
		.map((r) => ({ ...r, project: projectOf(r.cwd, folders), before: r.project })).filter((r) => r.project !== r.before);
	return sql.begin(async (tx) => {
		const rows: { uuid: string; project: string; cwd: string; placed: boolean | null }[] = await tx`SELECT uuid, project, cwd,
				(SELECT moved FROM xm.sessions s WHERE s.session_id = e.session_id) AS placed FROM xm.events e
			WHERE cwd IS NOT NULL AND (${after}::text IS NULL OR uuid > ${after}) ORDER BY uuid LIMIT ${SORT_BATCH}`;
		const events = moved(rows.filter((r) => !r.placed));
		const sessions = after === null ? moved<{ session_id: string; project: string; cwd: string }>(await tx`SELECT session_id, project, cwd FROM xm.sessions WHERE cwd IS NOT NULL AND NOT moved`) : [];
		if (events.length > 0) {
			await tx`UPDATE xm.events e SET project = r.project FROM jsonb_to_recordset(${JSON.stringify(events.map(({ uuid, project }) => ({ uuid, project })))}::text::jsonb)
				AS r(uuid text, project text) WHERE e.uuid = r.uuid`;
		}
		if (sessions.length > 0) {
			await tx`UPDATE xm.sessions s SET project = r.project FROM jsonb_to_recordset(${JSON.stringify(sessions.map(({ session_id, project }) => ({ session_id, project })))}::text::jsonb)
				AS r(session_id text, project text) WHERE s.session_id = r.session_id`;
		}
		return json(200, { scanned: rows.length, events: events.length, sessions: sessions.length, next: rows.length === SORT_BATCH ? rows[rows.length - 1].uuid : null });
	});
}

/** Gives everything stored for a project another name. When that name has work already, the two become one. */
/** Gives a session a name, which stands in place of its first prompt wherever sessions are listed. Without a name: takes it off. */
async function nameSession(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const given = optional(body.id, "id"), wanted = optional(body.name, "name");
	if (given === null || body.name === undefined) throw new BadRequest("id and name are required");
	const name = wanted === null ? null : redact(clean(wanted.replace(/\s+/g, " ").trim()) as string);
	if (name === "") throw new BadRequest("name must not be empty: null takes it off");
	if (name !== null && name.length > MAX_NAME) throw new BadRequest(`name must have at most ${MAX_NAME} characters`);
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await findSession(tx, given);
		if (!found) return json(404, { error: "session not found" });
		if (found.client === "note") throw new BadRequest("this is a note: its text says what it is, so it needs no name");
		if (found.first_prompt === null) throw new BadRequest("this session has no prompt, so no list shows it");
		const id: string = found.session_id, uuid = `title:${createHash("sha256").update(id).digest("hex")}`;
		await tx`DELETE FROM xm.events WHERE uuid = ${uuid}`;
		if (name !== null) {
			await tx`INSERT INTO xm.events (uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client)
				SELECT ${uuid}, session_id, first_ts, 'tool', ${NAME_TOOL}, ${name}, project, cwd, machine, account, client FROM xm.sessions WHERE session_id = ${id}`;
		}
		await tx`UPDATE xm.sessions SET title = ${name}, events = events + ${(name === null ? 0 : 1) - (found.title === null ? 0 : 1)}::int WHERE session_id = ${id}`;
		return json(200, { session_id: id, project: found.project, name, before: found.title });
	});
}

const TAG = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._/-]{0,49}$/u, MAX_TAGS = 20;

function tagsOf(value: unknown, name: string): string[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TAGS || !value.every((v) => typeof v === "string")) throw new BadRequest(`${name} must be a list of 1 to ${MAX_TAGS} tags`);
	return [...new Set(value.map((given: string) => {
		const tag = given.normalize("NFC").replace(/^#/, "").toLowerCase();
		if (!TAG.test(tag) || redact(tag) !== tag) throw new BadRequest("a tag is one word of at most 50 letters, digits, - _ . or /");
		return tag;
	}))];
}

/** The tag that a list is asked for, or null. */
const oneTag = (value: unknown) => { const given = optional(value, "tag"); return given === null ? null : tagsOf([given], "tag")[0]!; };

/** Gives a session tags or takes some off. `remove: true` takes off every one. */
const tagUuid = (id: string, tag: string) => `tag:${createHash("sha256").update(`${id}\n${tag}`).digest("hex")}`;

/** The tags that new sessions of a project get, stored as `<tag> <project>`. */
async function projectTags(sql: Query): Promise<{ tag: string; project: string }[]> {
	const [row] = await sql`SELECT value FROM xm.settings WHERE key = 'project_tags'`;
	return ((row?.value ?? []) as string[]).map((r) => { const at = r.indexOf(" "); return { tag: r.slice(0, at), project: r.slice(at + 1) }; });
}

async function saveProjectTags(tx: Query, rules: { tag: string; project: string }[]): Promise<void> {
	await tx`INSERT INTO xm.settings (key, value) VALUES ('project_tags', ${JSON.stringify([...new Set(rules.map((r) => `${r.tag} ${r.project}`))].sort())}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

/** GET: which tags new sessions of which project get. POST: adds some for a project, or takes them off. */
async function newTags(sql: Db, request: Request, url: URL): Promise<Response> {
	if (request.method === "GET") {
		const project = optional(url.searchParams.get("project"), "project");
		return json(200, { project_tags: (await projectTags(sql)).filter((r) => project === null || r.project === project) });
	}
	const body = await objectBody(request), project = optional(body.project, "project");
	if (project === null || project === "*" || (body.add === undefined) === (body.remove === undefined)) throw new BadRequest("one project, and add or remove, are required");
	const add = body.add === undefined ? [] : tagsOf(body.add, "add"), remove = body.remove === undefined || body.remove === true ? null : tagsOf(body.remove, "remove");
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const rules = await projectTags(tx), kept = body.add !== undefined ? rules : rules.filter((r) => r.project !== project || (remove !== null && !remove.includes(r.tag)));
		const all = [...kept, ...add.map((tag) => ({ tag, project }))];
		await saveProjectTags(tx, all);
		return json(200, { project, tags: [...new Set(all.filter((r) => r.project === project).map((r) => r.tag))].sort() });
	});
}

/** GET: what an hour of work with each tag costs. POST: sets it for one tag, or takes it off. */
async function tagRates(sql: Db, request: Request): Promise<Response> {
	if (request.method === "GET") {
		const [row] = await sql`SELECT value FROM xm.settings WHERE key = 'tag_rates'`;
		return json(200, { rates: Object.entries((row?.value ?? {}) as Record<string, number>).map(([tag, rate]) => ({ tag, rate })).sort((a, b) => a.tag.localeCompare(b.tag)) });
	}
	const body = await objectBody(request), tag = oneTag(body.tag), { rate } = body;
	if (tag === null || rate === undefined) throw new BadRequest("tag and rate are required");
	if (rate === null) await sql`UPDATE xm.settings SET value = value - ${tag}::text WHERE key = 'tag_rates'`;
	else {
		if (typeof rate !== "number" || !(rate >= 0.01) || rate >= 1e9 || Number(rate.toFixed(2)) !== rate) throw new BadRequest("rate must be an amount for an hour, such as 90 or 90.5, or null");
		await sql`INSERT INTO xm.settings (key, value) VALUES ('tag_rates', ${JSON.stringify({ [tag]: rate })}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = xm.settings.value || EXCLUDED.value`;
	}
	return json(200, { tag, rate });
}

async function tagSession(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const given = optional(body.id, "id");
	if (given === null || (body.add === undefined) === (body.remove === undefined)) throw new BadRequest("id, and add or remove, are required");
	const add = body.add === undefined ? [] : tagsOf(body.add, "add"), all = body.remove === true, remove = body.remove === undefined || all ? [] : tagsOf(body.remove, "remove");
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await findSession(tx, given);
		if (!found) return json(404, { error: "session not found" });
		const id: string = found.session_id, rows = add.map((text) => ({ text, uuid: tagUuid(id, text) }));
		const added = await tx`INSERT INTO xm.events (uuid, session_id, ts, kind, tool, text, project, cwd, machine, account, client)
			SELECT r.uuid, session_id, first_ts, 'tool', 'session_tag', r.text, project, cwd, machine, account, client
			FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS r(uuid text, text text), xm.sessions WHERE session_id = ${id}
			ON CONFLICT (uuid) DO NOTHING RETURNING 1`;
		const gone = all || remove.length > 0 ? await tx`DELETE FROM xm.events WHERE session_id = ${id} AND tool = 'session_tag'
			AND (${all}::boolean OR text IN (SELECT jsonb_array_elements_text(${JSON.stringify(remove)}::text::jsonb))) RETURNING 1` : [];
		await tx`UPDATE xm.sessions SET events = events + ${added.length - gone.length}::int WHERE session_id = ${id}`;
		const tags = await tx`SELECT text FROM xm.events WHERE session_id = ${id} AND tool = 'session_tag' ORDER BY text`;
		return json(200, { session_id: id, project: found.project, tags: tags.map((t: { text: string }) => t.text) });
	});
}

/** Every tag, the most used first. */
async function tags(sql: Db, url: URL): Promise<Response> {
	const project = await projectParam(sql, optional(url.searchParams.get("project"), "project"), optional(url.searchParams.get("cwd"), "cwd"));
	return json(200, { project, tags: await sql`SELECT e.text AS tag, count(*)::int AS sessions, max(s.last_ts) AS last_ts FROM xm.events e JOIN xm.sessions s USING (session_id)
		WHERE e.tool = 'session_tag' AND (${project}::text IS NULL OR s.project = ${project}) GROUP BY 1 ORDER BY 2 DESC, 1` });
}

const MAX_NOTE = 20_000;

/** Puts another text in a note. The old text is gone. */
async function editNote(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const given = optional(body.id, "id"), wanted = optional(body.text, "text");
	if (given === null || wanted === null) throw new BadRequest("id and text are required");
	const text = redact(clean(wanted) as string);
	if (text.length > MAX_NOTE) throw new BadRequest(`text must have at most ${MAX_NOTE} characters`);
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await findSession(tx, given);
		if (!found) return json(404, { error: "session not found" });
		if (found.client !== "note") throw new BadRequest("this is not a note, and what a session did cannot be changed");
		await tx`UPDATE xm.events SET text = ${text} WHERE session_id = ${found.session_id} AND kind = 'prompt'`;
		await tx`UPDATE xm.sessions SET first_prompt = left(${text}, 2000) WHERE session_id = ${found.session_id}`;
		return json(200, { session_id: found.session_id, project: found.project });
	});
}

async function moveSession(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const given = optional(body.id, "id"), to = optional(body.to, "to");
	if (given === null || to === null) throw new BadRequest("id and to are required");
	if (to === "*") throw new BadRequest("* means every project, so it cannot be a name");
	return sql.begin(async (tx) => {
		// No batch is stored meanwhile, so none is left behind in the old project.
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const found = await findSession(tx, given);
		if (!found) return json(404, { error: "session not found" });
		const id: string = found.session_id;
		const [{ known }] = await tx`SELECT EXISTS (SELECT 1 FROM xm.sessions WHERE project = ${to}) OR EXISTS (SELECT 1 FROM xm.work_state WHERE project = ${to}) AS known`;
		await tx`UPDATE xm.sessions SET project = ${to}, moved = true WHERE session_id = ${id}`;
		await tx`UPDATE xm.events SET project = ${to} WHERE session_id = ${id} AND project <> ${to}`;
		return json(200, { session_id: id, project: found.project, to, events: found.events, new_project: !known });
	});
}

async function renameProject(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const project = optional(body.project, "project"), to = optional(body.to, "to");
	if (project === null || to === null) throw new BadRequest("project and to are required");
	if (project === to) throw new BadRequest("project and to are the same name");
	if (to === "*") throw new BadRequest("* means every project, so it cannot be a name");
	if (body.dry_run !== undefined && typeof body.dry_run !== "boolean") throw new BadRequest("dry_run must be true or false");
	const dry_run = body.dry_run === true;
	return sql.begin(async (tx) => {
		// No batch is stored meanwhile, so none is left behind under the old name.
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const count = async (name: string) => (await tx`SELECT (SELECT count(*)::int FROM xm.sessions WHERE project = ${name}) AS sessions,
			(SELECT count(*)::int FROM xm.events WHERE project = ${name}) AS events,
			(SELECT count(*)::int FROM xm.work_state WHERE project = ${name}) AS list_entries`)[0] as { sessions: number; events: number; list_entries: number };
		const moved = await count(project), there = await count(to);
		if (moved.sessions + moved.events + moved.list_entries === 0) return json(404, { error: "project not found" });
		if (!dry_run) {
			await tx`UPDATE xm.events SET project = ${to} WHERE project = ${project}`;
			await tx`UPDATE xm.sessions SET project = ${to} WHERE project = ${project}`;
			await tx`UPDATE xm.work_state SET project = ${to} WHERE project = ${project}`;
			const rules = await projectTags(tx);
			if (rules.some((r) => r.project === project)) await saveProjectTags(tx, rules.map((r) => (r.project === project ? { ...r, project: to } : r)));
		}
		return json(200, { project, to, ...moved, merged: there.sessions + there.events + there.list_entries > 0, dry_run });
	});
}

/** Writes the tables again without the room that deleted rows left, so that the disk gets it back. Other requests wait meanwhile. */
async function compact(sql: Db): Promise<Response> {
	const bytes = async (): Promise<number> => (await sql`SELECT pg_database_size(current_database())::float8 AS bytes`)[0].bytes;
	const before = await bytes();
	for (const table of ["events", "sessions", "work_state", "deleted_sessions", "settings"]) await sql.unsafe(`VACUUM (FULL, ANALYZE) xm.${table}`);
	return json(200, { bytes_before: before, bytes_after: await bytes() });
}

/** The machines whose work is stored, the latest first. */
async function machines(sql: Db): Promise<Response> {
	return json(200, { machines: await sql`SELECT machine, count(*)::int AS sessions, max(last_ts) AS last_ts FROM xm.sessions GROUP BY machine ORDER BY max(last_ts) DESC, machine` });
}

/** Gives everything of a machine another name, after the machine got one. When that name has work already, the two become one. */
async function renameMachine(sql: Db, body: Record<string, unknown>): Promise<Response> {
	const machine = optional(body.machine, "machine"), to = optional(body.to, "to");
	if (machine === null || to === null) throw new BadRequest("machine and to are required");
	if (machine === to) throw new BadRequest("machine and to are the same name");
	if (body.dry_run !== undefined && typeof body.dry_run !== "boolean") throw new BadRequest("dry_run must be true or false");
	const dry_run = body.dry_run === true;
	return sql.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(${DELETE_LOCK})`;
		const count = async (name: string) => (await tx`SELECT (SELECT count(*)::int FROM xm.sessions WHERE machine = ${name}) AS sessions,
			(SELECT count(*)::int FROM xm.events WHERE machine = ${name}) AS events,
			(SELECT count(*)::int FROM xm.work_state WHERE machine = ${name}) AS list_entries`)[0] as { sessions: number; events: number; list_entries: number };
		const moved = await count(machine), there = await count(to);
		if (moved.sessions + moved.events + moved.list_entries === 0) return json(404, { error: "machine not found" });
		if (!dry_run) {
			await tx`UPDATE xm.events SET machine = ${to} WHERE machine = ${machine}`;
			await tx`UPDATE xm.sessions SET machine = ${to} WHERE machine = ${machine}`;
			await tx`UPDATE xm.work_state SET machine = ${to} WHERE machine = ${machine}`;
		}
		return json(200, { machine, to, ...moved, merged: there.sessions + there.events + there.list_entries > 0, dry_run });
	});
}

async function transfer(sql: Db, request: Request, url: URL): Promise<Response> {
	const body = request.method === "POST" ? await objectBody(request) : null;
	const part = optional(body ? body.part : url.searchParams.get("part"), "part") as Part | null;
	if (part === null || !PARTS.includes(part) || (body && part === "events")) throw new BadRequest(`part must be one of ${PARTS.slice(0, body ? 2 : 3).join(", ")}`);
	if (!body) {
		const project = optional(url.searchParams.get("project"), "project");
		const tag = oneTag(url.searchParams.get("tag"));
		const since = parseTime(optional(url.searchParams.get("since"), "since"), "since"), until = parseTime(optional(url.searchParams.get("until"), "until"), "until");
		return json(200, { project, ...(tag === null ? {} : { tag }), ...(since === null ? {} : { since }), ...(until === null ? {} : { until }), ...await exportPage(sql, part, optional(url.searchParams.get("after"), "after"), project, tag, since, until) });
	}
	const required = part === "deleted" ? ["session_id", "deleted_at"] : ["project", "list_name", "created_at"];
	const valid = (row: any) => typeof row === "object" && row !== null && required.every((key) => typeof row[key] === "string" && row[key])
		&& Number.isFinite(Date.parse(row.deleted_at ?? row.created_at)) && (part === "deleted" || (typeof row.fields === "object" && row.fields !== null && !Array.isArray(row.fields)));
	if (!Array.isArray(body.rows) || body.rows.length > MAX_BATCH || !body.rows.every(valid)) throw new BadRequest(`rows must be an array of at most ${MAX_BATCH} rows of an export`);
	const rows = JSON.parse(JSON.stringify(body.rows, (_k, v) => (typeof v === "string" ? redact(clean(v) as string) : v))) as unknown[];
	return json(200, { inserted: await importRows(sql, part as "deleted" | "lists", rows) });
}

async function route(sql: Db, request: Request, pathname: string): Promise<Response> {
	const url = new URL(request.url);
	if (pathname === "/x/ingest" && request.method === "POST") return ingest(sql, await objectBody(request));
	if (pathname === "/x/search" && request.method === "POST") return search(sql, await objectBody(request));
	if (pathname === "/x/session" && request.method === "GET") return session(sql, url);
	if (pathname === "/x/session" && request.method === "DELETE") return deleteSession(sql, url);
	if (pathname === "/x/redact" && request.method === "POST") return redactStored(sql, await objectBody(request));
	if (pathname === "/x/session/name" && request.method === "POST") return nameSession(sql, await objectBody(request));
	if (pathname === "/x/project/tags" && (request.method === "GET" || request.method === "POST")) return newTags(sql, request, new URL(request.url));
	if (pathname === "/x/session/tag" && request.method === "POST") return tagSession(sql, await objectBody(request));
	if (pathname === "/x/tags" && request.method === "GET") return tags(sql, url);
	if (pathname === "/x/tags/rates" && (request.method === "GET" || request.method === "POST")) return tagRates(sql, request);
	if (pathname === "/x/note" && request.method === "POST") return editNote(sql, await objectBody(request));
	if (pathname === "/x/session/move" && request.method === "POST") return moveSession(sql, await objectBody(request));
	if (pathname === "/x/sessions" && request.method === "GET") return sessions(sql, url);
	if (pathname === "/x/sessions" && request.method === "DELETE") return deleteOld(sql, url);
	if (pathname === "/x/file" && request.method === "GET") return file(sql, url);
	if (pathname === "/x/files" && request.method === "GET") return files(sql, url);
	if (pathname === "/x/related" && request.method === "GET") return related(sql, url);
	if (pathname === "/x/prompts" && request.method === "GET") return prompts(sql, url);
	if (pathname === "/x/code" && request.method === "GET") return code(sql, url);
	if (pathname === "/x/links" && request.method === "GET") return links(sql, url);
	if (pathname === "/x/events" && request.method === "GET") return events(sql, url);
	if (pathname === "/x/commands" && request.method === "GET") return commands(sql, url);
	if (pathname === "/x/stats" && request.method === "GET") return stats(sql, url);
	if (pathname === "/x/space" && request.method === "GET") return space(sql, url);
	if (pathname === "/x/when" && request.method === "GET") return when(sql, url);
	if (pathname === "/x/hours" && request.method === "GET") return hours(sql, url);
	if (pathname === "/x/tokens" && request.method === "GET") return tokens(sql, url);
	if (pathname === "/x/tokens" && request.method === "POST") {
		const counts = countsOf((await objectBody(request)).counts);
		return counts === null ? json(400, { error: "counts must be an array of at most 2000 valid counts" }) : json(200, { stored: await storeTokens(sql, counts) });
	}
	if (pathname === "/x/recap" && request.method === "GET") return recap(sql, url);
	if (pathname === "/x/context" && request.method === "GET") return context(sql, url);
	if (pathname === "/x/work-state" && (request.method === "GET" || request.method === "POST")) return workState(sql, request, url);
	if (pathname === "/x/work-state/move" && request.method === "POST") return moveInLists(sql, request);
	if (pathname === "/x/work-state/rename" && request.method === "POST") return renameTask(sql, request);
	if (pathname === "/x/work-state" && request.method === "DELETE") return deleteList(sql, url);
	if (pathname === "/x/tag" && request.method === "DELETE") return deleteTag(sql, url);
	if (pathname === "/x/undelete" && request.method === "POST") return undelete(sql, request);
	if (pathname === "/x/project" && request.method === "DELETE") return deleteProject(sql, url);
	if (pathname === "/x/restored" && request.method === "GET") return json(200, { restored: (await sql`SELECT value FROM xm.settings WHERE key = 'restored'`)[0]?.value ?? null });
	if (pathname === "/x/projects" && (request.method === "GET" || request.method === "POST")) return projects(sql, request);
	if (pathname === "/x/private" && (request.method === "GET" || request.method === "POST")) return privacy(sql, request);
	if (pathname === "/x/pins" && (request.method === "GET" || request.method === "POST")) return pins(sql, request, url);
	if (pathname === "/x/pins/until" && request.method === "POST") return pins(sql, request, url, true);
	if (pathname === "/x/projects/sort" && request.method === "POST") return sortProjects(sql, await objectBody(request));
	if (pathname === "/x/projects/rename" && request.method === "POST") return renameProject(sql, await objectBody(request));
	if (pathname === "/x/machines" && request.method === "GET") return machines(sql);
	if (pathname === "/x/machines/rename" && request.method === "POST") return renameMachine(sql, await objectBody(request));
	if (pathname === "/x/keep" && (request.method === "GET" || request.method === "POST")) return keep(sql, request);
	if (pathname === "/x/compact" && request.method === "POST") return compact(sql);
	if (pathname === "/x/export" && request.method === "GET") return transfer(sql, request, url);
	if (pathname === "/x/import" && request.method === "POST") return transfer(sql, request, url);
	return json(404, { error: "not found" });
}

export async function handleXm(sql: Db, request: Request, pathname: string): Promise<Response> {
	try {
		return await route(sql, request, pathname);
	} catch (error) {
		if (error instanceof BadRequest) return json(400, { error: error.message });
		throw error;
	}
}
