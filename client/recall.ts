/** Per-prompt recall: turn a prompt into a search, keep only hits that share several of its distinctive words. */

export interface SearchHit { uuid: string; session_id: string; ts: string; kind: string; tool: string | null; text: string; machine: string;
	/** How many of the prompt's words the query that found this hit required. */
	matched?: number }

const STOP = new Set(("this that with from have will what when where which there their them then than they your yours " +
	"been were just also only into onto over under about after before again could would should need make made "
	+ "like want does done doing please check find look show tell give using used use run running rerun start stop "
	+ "file files code change changes update fix issue work working because some more most other same each every "
	+ "here very much many such sure okay thanks thank yes all any can let lets now new not but and for the are "
	+ "never always still again does doesn't didn't isn't why how "
	+ "was its it's i'm don't can't").split(/\s+/));

const MAX_KEYWORDS = 8;
const MAX_HITS = 5;
export const MAX_RECALL = 2000;

/** Distinctive words, identifier-like first (digits, dashes, dots, underscores), then longest. */
export function keywords(prompt: string): string[] {
	const seen = new Set<string>();
	const words = (prompt.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*[\p{L}\p{M}\p{N}]/gu) ?? [])
		// A Korean word of two letters says as much as an English one of four.
		.filter((w) => w.length >= (/\p{Script=Hangul}/u.test(w) ? 2 : 4) && !STOP.has(w) && !/^\d+$/.test(w))
		.filter((w) => !seen.has(w) && seen.add(w));
	const isId = (w: string) => /[\d._-]/.test(w);
	return words.sort((a, b) => Number(isId(b)) - Number(isId(a)) || b.length - a.length).slice(0, MAX_KEYWORDS);
}

/**
 * websearch_to_tsquery texts, each an AND (quoted so a dash is not read as NOT): all words, then the top 3, then the
 * top 2. The API orders by recency, so an OR query fills every slot with recent one-word matches; ANDs do not.
 */
export function toQueries(words: string[]): { text: string; words: number }[] {
	const sizes = new Set([words.length, 3, 2].filter((n) => n >= 2 && n <= words.length));
	return [...sizes].map((n) => ({ text: words.slice(0, n).map((w) => `"${w}"`).join(" "), words: n }));
}

/** Hits from other sessions matching at least 2 words (or the only word), best match first, one per session. */
export function rank(hits: SearchHit[], words: string[], ownSession?: string): SearchHit[] {
	const need = Math.min(2, words.length);
	const bySession = new Map<string, { hit: SearchHit; score: number }>();
	for (const hit of hits) {
		if (hit.session_id === ownSession) continue;
		const text = hit.text.toLowerCase();
		// The API clips text to 400 characters, so words further in are known only from the query that matched.
		const score = Math.max(hit.matched ?? 0, words.filter((w) => text.includes(w)).length);
		if (score < need) continue;
		const prev = bySession.get(hit.session_id);
		if (!prev || score > prev.score) bySession.set(hit.session_id, { hit, score });
	}
	return [...bySession.values()].sort((a, b) => b.score - a.score || b.hit.ts.localeCompare(a.hit.ts))
		.slice(0, MAX_HITS).map((x) => x.hit);
}

export function renderRecall(hits: SearchHit[], words: string[]): string {
	const lines = [`# extra-memory: past work matching ${words.slice(0, 4).join(", ")} (UTC)`];
	for (const h of hits) {
		const what = h.tool ? `${h.kind}:${h.tool}` : h.kind;
		lines.push(`- ${h.ts.slice(0, 16).replace("T", " ")} [${h.machine}] ${what}: ${h.text.replace(/\s+/g, " ").trim().slice(0, 200)}`);
		lines.push(`  session ${h.session_id}, event ${h.uuid}`);
	}
	lines.push("Check these before investigating from scratch: the extra-memory tool session, with around set to an event id, shows that event in full and what followed.");
	return lines.join("\n").slice(0, MAX_RECALL);
}
