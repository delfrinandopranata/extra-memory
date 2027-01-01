/** `extra-memory tag`: words that group sessions, across projects and machines. */
import { api, type ClientConfig } from "../client/common";
import { savedRates } from "./rates";
import { InputError, OldMemoryError, UsageError } from "./usage";

const TIMEOUT_MS = 10_000;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const list = (tags: string[]) => tags.map((t) => `#${t}`).join(" ");

/** Which tags new sessions of which project get. A memory from before 2.154.0 has none. */
export async function projectTags(config: ClientConfig, project?: string) {
	try {
		return (await api<{ project_tags: { tag: string; project: string }[] }>(config, `/x/project/tags${project === undefined ? "" : `?${new URLSearchParams({ project })}`}`, { timeoutMs: TIMEOUT_MS })).project_tags;
	} catch (error) { if (/ 404: /.test(String(error))) return []; throw error; }
}

/** Says which tags new sessions of a project get from now on. What is stored already does not change. */
export async function tagNew(config: ClientConfig, words: string[], project: string, remove: boolean) {
	const data = await api<{ project: string; tags: string[] }>(config, "/x/project/tags", { body: { project, ...(remove ? { remove: words } : { add: words }) }, timeoutMs: TIMEOUT_MS });
	return { data, text: data.tags.length > 0 ? `New sessions of ${data.project} get: ${list(data.tags)}` : `New sessions of ${data.project} get no tag.` };
}

export async function tags(config: ClientConfig, project: string | undefined) {
	const data = await api<{ tags: { tag: string; sessions: number; last_ts: string }[] }>(config, `/x/tags${project === undefined ? "" : `?${new URLSearchParams({ project })}`}`, { timeoutMs: TIMEOUT_MS });
	const [auto, rates] = await Promise.all([projectTags(config, project), savedRates(config)]), price = (tag: string) => (rates.has(tag) ? `, ${rates.get(tag)} an hour` : ""), unused = project === undefined ? [...rates.keys()].filter((tag) => !data.tags.some((t) => t.tag === tag)) : [];
	const rules = [...Map.groupBy(auto, (r) => r.project)].map(([name, all]) => `New sessions of ${name} get: ${list(all.map((r) => r.tag))}`);
	return { data: { tags: data.tags.map((t) => (rates.has(t.tag) ? { ...t, rate: rates.get(t.tag) } : t)), project_tags: auto }, text: [data.tags.length === 0 ? `No session ${project === undefined ? "" : `of project ${project} `}has a tag yet. Give one with: extra-memory tag <id> <tag>`
		: data.tags.map((t) => `#${t.tag}  ${count(t.sessions, "session")}, last on ${t.last_ts.slice(0, 10)}${price(t.tag)}`).join("\n"), ...unused.map((tag) => `#${tag}  no session yet${price(tag)}`), ...(rules.length > 0 ? ["", ...rules] : [])].join("\n") };
}

export async function tag(config: ClientConfig, id: string, words: string[], remove: boolean) {
	if (!remove && words.length === 0) throw new UsageError("say the tag: tag <id> <tag>. To take tags off: tag <id> --remove");
	const data = await api<{ session_id: string; project: string; tags: string[] }>(config, "/x/session/tag", { body: { id, ...(remove ? { remove: words.length > 0 ? words : true } : { add: words }) }, timeoutMs: TIMEOUT_MS });
	return { data, text: data.tags.length > 0 ? `Session ${data.session_id} has: ${list(data.tags)}` : `Session ${data.session_id} has no tag.` };
}

/** Gives a tag another name in every session that has it. A session that has both keeps the new one. */
export async function renameTag(config: ClientConfig, given: string, wanted: string) {
	const bare = (tag: string) => tag.trim().replace(/^#/, "").toLowerCase(), [from, to] = [bare(given), bare(wanted)];
	if (!from || !to || from === to) throw new UsageError("give two different tags: tag <old tag> --to <new tag>");
	const done = new Set<string>();
	for (;;) {
		// A session that is done is not in the next answer any more.
		const { tag: known, sessions } = await api<{ tag?: string; sessions: { session_id: string }[] }>(config, `/x/sessions?${new URLSearchParams({ tag: from, limit: "100" })}`, { timeoutMs: TIMEOUT_MS });
		if (!known) throw new OldMemoryError();
		const left = sessions.filter((s) => !done.has(s.session_id));
		if (left.length === 0) break;
		for (const { session_id: id } of left) {
			// The new one first: if this stops halfway, no session has lost its tag.
			await api(config, "/x/session/tag", { body: { id, add: [to] }, timeoutMs: TIMEOUT_MS });
			await api(config, "/x/session/tag", { body: { id, remove: [from] }, timeoutMs: TIMEOUT_MS });
			done.add(id);
		}
	}
	const rates = await savedRates(config), rate = rates.get(from);
	const rated = rate === undefined ? 0 : 1;
	if (rate !== undefined) {
		if (!rates.has(to)) await api(config, "/x/tags/rates", { body: { tag: to, rate }, timeoutMs: TIMEOUT_MS });
		await api(config, "/x/tags/rates", { body: { tag: from, rate: null }, timeoutMs: TIMEOUT_MS });
	}
	const rules = (await projectTags(config)).filter((r) => r.tag === from);
	for (const { project } of rules) {
		await api(config, "/x/project/tags", { body: { project, add: [to] }, timeoutMs: TIMEOUT_MS });
		await api(config, "/x/project/tags", { body: { project, remove: [from] }, timeoutMs: TIMEOUT_MS });
	}
	if (done.size + rules.length + rated === 0) throw new InputError(`No session has the tag #${from}.\nSee all tags with: extra-memory tag`);
	return { data: { tag: from, to, sessions: done.size }, text: `#${from} is now #${to}, in ${count(done.size, "session")}.` };
}

/** Gives every session of a project, or of a time, the same tags, or takes them off. */
export async function tagAll(config: ClientConfig, words: string[], filter: Record<string, string | undefined>, remove: boolean, dryRun: boolean) {
	const ids: string[] = [], given = Object.entries(filter).filter((e): e is [string, string] => e[1] !== undefined);
	for (let offset: number | null = 0; offset !== null;) {
		const page: { sessions: { session_id: string }[]; next_offset: number | null } = await api(config, `/x/sessions?${new URLSearchParams([...given, ["limit", "100"], ["offset", String(offset)]])}`, { timeoutMs: TIMEOUT_MS });
		ids.push(...page.sessions.map((s) => s.session_id));
		offset = page.next_offset;
	}
	if (ids.length === 0) throw new InputError("No session matches.\nFind names with: extra-memory projects");
	const named = list([...new Set(words.map((w) => w.trim().replace(/^#/, "").toLowerCase()))]), sessions = count(ids.length, "session");
	if (!dryRun) for (const id of new Set(ids)) await api(config, "/x/session/tag", { body: { id, ...(remove ? { remove: words } : { add: words }) }, timeoutMs: TIMEOUT_MS });
	return { data: { tags: words, sessions: ids.length, removed: remove, dry_run: dryRun }, text: dryRun ? `${sessions} would ${remove ? "lose" : "get"} ${named}. Nothing was changed.` : remove ? `${sessions} ${ids.length === 1 ? "is" : "are"} without ${named} now.` : `${sessions} ${ids.length === 1 ? "has" : "have"} ${named} now.` };
}
