/** How many tokens the answers of the models took: stored once for each answer, apart from the events, and counted for a time. */
import type { Db, Query } from "./db";
import { type TokenCount, validCounts } from "./event";

export const TOKENS_SCHEMA = `
CREATE TABLE IF NOT EXISTS xm.tokens (
  uuid TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES xm.sessions ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL,
  model TEXT,
  input BIGINT NOT NULL,
  output BIGINT NOT NULL,
  cache_read BIGINT NOT NULL,
  cache_write BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_ts ON xm.tokens (ts);
CREATE INDEX IF NOT EXISTS tokens_session ON xm.tokens (session_id);
`;

const MAX_COUNTS = 2000, NUMBERS = ["input", "output", "cache_read", "cache_write"] as const;

/** What the API accepts at once. */
export const countsOf = (given: unknown): TokenCount[] | null =>
	(Array.isArray(given) && given.length <= MAX_COUNTS && validCounts(given) && (given as TokenCount[]).every((c) => typeof c.session_id === "string") ? given as TokenCount[] : null);

/** Only for sessions that are stored: those of private folders and deleted ones are not. */
export async function storeTokens(sql: Query, counts: TokenCount[]): Promise<number> {
	if (counts.length === 0) return 0;
	const unique = [...new Map(counts.map((c) => [c.uuid, c])).values()];
	// Locks the sessions, so that none is deleted meanwhile. An answer that was read before its end has a higher count later, and so has a session of a tool that keeps only its sum.
	const stored = await sql`WITH known AS MATERIALIZED (SELECT session_id FROM xm.sessions
			WHERE session_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(unique.map((c) => c.session_id))])}::text::jsonb))) FOR KEY SHARE)
		INSERT INTO xm.tokens AS t (uuid, session_id, ts, model, input, output, cache_read, cache_write)
		SELECT uuid, session_id, ts, model, input, output, cache_read, cache_write
		FROM jsonb_to_recordset(${JSON.stringify(unique)}::text::jsonb) AS r(uuid text, session_id text, ts timestamptz, model text, input bigint, output bigint, cache_read bigint, cache_write bigint)
			JOIN known USING (session_id)
		ON CONFLICT (uuid) DO UPDATE SET ts = EXCLUDED.ts, input = EXCLUDED.input, output = EXCLUDED.output, cache_read = EXCLUDED.cache_read, cache_write = EXCLUDED.cache_write WHERE EXCLUDED.output > t.output
		RETURNING t.uuid`;
	return stored.length;
}

/** Gives the first event of each session its token counts, for an export (never a tag, as an export of one tag leaves out the others): a reader that does not know the field passes over it. */
export async function withTokens(sql: Db, events: Record<string, unknown>[], project: string | null): Promise<Record<string, unknown>[]> {
	const counted: { uuid: string; tokens: unknown }[] = await sql`SELECT first.uuid, (SELECT json_agg(json_build_object('uuid', t.uuid, 'ts', t.ts, 'model', t.model, 'input', t.input, 'output', t.output, 'cache_read', t.cache_read, 'cache_write', t.cache_write) ORDER BY t.ts, t.uuid)
				FROM xm.tokens t WHERE t.session_id = s.session_id) AS tokens
		FROM jsonb_array_elements_text(${JSON.stringify([...new Set(events.map((e) => e.session_id))])}::text::jsonb) AS s(session_id)
			CROSS JOIN LATERAL (SELECT uuid FROM xm.events e WHERE e.session_id = s.session_id AND (${project}::text IS NULL OR e.project = ${project}) AND e.tool IS DISTINCT FROM 'session_tag' ORDER BY ts, uuid LIMIT 1) first
		WHERE EXISTS (SELECT 1 FROM xm.tokens t WHERE t.session_id = s.session_id)
		  AND first.uuid IN (SELECT jsonb_array_elements_text(${JSON.stringify(events.map((e) => e.uuid))}::text::jsonb))`;
	const of = new Map(counted.map((c) => [c.uuid, c.tokens]));
	return of.size === 0 ? events : events.map((e) => (of.has(e.uuid as string) ? { ...e, tokens: of.get(e.uuid as string) } : e));
}

/** What one session took, in all and per model, or null where that is not known. */
export async function sessionTokens(sql: Db, id: string): Promise<unknown> {
	const [row] = await sql`SELECT sum(input)::float8 AS input, sum(output)::float8 AS output, sum(cache_read)::float8 AS cache_read, sum(cache_write)::float8 AS cache_write, json_agg(DISTINCT model) FILTER (WHERE model IS NOT NULL) AS models
		FROM xm.tokens WHERE session_id = ${id}`;
	if (row.output === null) return null;
	const per_model = await sql`SELECT coalesce(model, 'unknown') AS model, sum(input)::float8 AS input, sum(output)::float8 AS output, sum(cache_read)::float8 AS cache_read, sum(cache_write)::float8 AS cache_write
		FROM xm.tokens WHERE session_id = ${id} GROUP BY 1 ORDER BY sum(output) DESC, 1`;
	return { ...row, models: row.models ?? [], per_model };
}

interface Asked { project: string | null; tag: string | null; machine: string | null; client: string | null; since: string | null; until: string | null; zone: string | null; per?: "week" | "month" | null }

/** The sums of a time: of all, and of each day, model, project, tag, AI tool and machine. A session with two tags counts for each. The days are the newest 31 with work, the sessions the 10 whose models wrote most. With `per`, also of each week, from its Monday on, or month. */
export async function countTokens(sql: Db, f: Asked) {
	const [row] = await sql`WITH e AS MATERIALIZED (
			SELECT session_id, coalesce(model, 'unknown') AS model, s.project, s.machine, lower(s.client) AS client, to_char(t.ts AT TIME ZONE coalesce(${f.zone}::text, 'UTC'), 'YYYY-MM-DD') AS day,
				sum(input)::float8 AS input, sum(output)::float8 AS output, sum(cache_read)::float8 AS cache_read, sum(cache_write)::float8 AS cache_write
			FROM xm.tokens t JOIN xm.sessions s USING (session_id)
			WHERE t.ts >= ${f.since}::timestamptz AND (${f.until}::timestamptz IS NULL OR t.ts < ${f.until}::timestamptz)
			  AND (${f.project}::text IS NULL OR s.project = ${f.project})
			  AND (${f.machine}::text IS NULL OR s.machine = ${f.machine})
			  AND (${f.client}::text IS NULL OR lower(s.client) = lower(${f.client}))
			  AND (${f.tag}::text IS NULL OR session_id IN (SELECT session_id FROM xm.events WHERE tool = 'session_tag' AND text = ${f.tag}))
			GROUP BY 1, 2, 3, 4, 5, 6),
		sums AS (SELECT GROUPING(day, model, project, client, machine) AS of, day, model, project, client, machine, count(DISTINCT session_id)::int AS sessions,
				coalesce(sum(input), 0) AS input, coalesce(sum(output), 0) AS output, coalesce(sum(cache_read), 0) AS cache_read, coalesce(sum(cache_write), 0) AS cache_write
			FROM e GROUP BY GROUPING SETS ((), (day), (model), (project), (client), (machine), (project, model))),
		most AS (SELECT session_id, sum(input) AS input, sum(output) AS output, sum(cache_read) AS cache_read, sum(cache_write) AS cache_write
			FROM e GROUP BY 1 ORDER BY sum(output) DESC, session_id LIMIT 10)
		SELECT coalesce(json_agg(s ORDER BY output DESC, input DESC, coalesce(model, project, client, machine)), '[]') AS sums,
			(SELECT coalesce(json_agg(json_build_object('session_id', session_id, 'project', s.project, 'client', s.client, 'last_ts', s.last_ts, 'first_prompt', left(coalesce(s.title, s.first_prompt), 240),
				'input', m.input, 'output', m.output, 'cache_read', m.cache_read, 'cache_write', m.cache_write,
				'models', (SELECT json_agg(p ORDER BY output DESC, model) FROM (SELECT model, sum(input) AS input, sum(output) AS output, sum(cache_read) AS cache_read, sum(cache_write) AS cache_write FROM e WHERE e.session_id = m.session_id GROUP BY 1) p)) ORDER BY m.output DESC, session_id), '[]') FROM most m JOIN xm.sessions s USING (session_id)) AS sessions
			, (SELECT json_agg(p ORDER BY start DESC) FROM (SELECT left(to_char(date_trunc(coalesce(${f.per ?? null}::text, 'week'), day::timestamp), 'YYYY-MM-DD'), CASE ${f.per ?? null}::text WHEN 'month' THEN 7 ELSE 10 END) AS start, count(DISTINCT session_id)::int AS sessions,
				sum(input) AS input, sum(output) AS output, sum(cache_read) AS cache_read, sum(cache_write) AS cache_write FROM e WHERE ${f.per ?? null}::text IS NOT NULL GROUP BY 1) p) AS periods
			, (SELECT json_agg(t) FROM (SELECT GROUPING(model) AS all_models, tag, model, count(DISTINCT session_id)::int AS sessions, sum(input) AS input, sum(output) AS output, sum(cache_read) AS cache_read, sum(cache_write) AS cache_write
				FROM e JOIN (SELECT DISTINCT session_id, text AS tag FROM xm.events WHERE tool = 'session_tag') g USING (session_id) GROUP BY GROUPING SETS ((tag), (tag, model)) ORDER BY sum(output) DESC, tag, model) t) AS tags
		FROM sums s`;
	// GROUPING has a bit for each column that a sum is not about.
	const ALL = 31, BITS: Record<string, number> = { day: 16, model: 8, project: 4, client: 2, machine: 1 };
	const of = (name: string) => (row.sums as Record<string, unknown>[]).filter((s) => s.of === ALL - BITS[name]! && s[name] !== null)
		.map((s) => ({ [name]: s[name], sessions: s.sessions, input: s.input, output: s.output, cache_read: s.cache_read, cache_write: s.cache_write })) as unknown as ({ sessions: number } & Record<typeof NUMBERS[number], number> & Record<string, unknown>)[];
	const { sessions, input, output, cache_read, cache_write } = (row.sums as any[]).find((s) => s.of === ALL);
	const days = of("day").sort((a, b) => (String(a.day) < String(b.day) ? 1 : -1));
	const modelsOf = (list: any[] = []) => list.map((m) => ({ model: m.model, sessions: m.sessions, input: m.input, output: m.output, cache_read: m.cache_read, cache_write: m.cache_write }));
	const both = Map.groupBy((row.sums as any[]).filter((s) => s.of === ALL - BITS.project! - BITS.model!), (s) => s.project);
	const [tagged, parts] = [1, 0].map((all) => ((row.tags ?? []) as any[]).filter((t) => t.all_models === all)), perTag = Map.groupBy(parts!, (t) => t.tag);
	const tags = tagged!.slice(0, 20).map((t) => ({ tag: t.tag, sessions: t.sessions, input: t.input, output: t.output, cache_read: t.cache_read, cache_write: t.cache_write, models: modelsOf(perTag.get(t.tag)) }));
	const projects = of("project").slice(0, 20).map((p) => ({ ...p, models: modelsOf(both.get(p.project)) }));
	return { totals: { sessions, input, output, cache_read, cache_write }, days: days.slice(0, 31), day_count: days.length, ...(f.per ? { per: f.per, periods: row.periods ?? [] } : {}), models: of("model"), projects, tags, clients: of("client"), machines: of("machine"), sessions: row.sessions };
}
