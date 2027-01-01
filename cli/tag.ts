/** `extra-memory tag`: words that group sessions, across projects and machines. */
import { api, type ClientConfig } from "../client/common";
import { InputError, OldMemoryError, UsageError } from "./usage";

const TIMEOUT_MS = 10_000;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const list = (tags: string[]) => tags.map((t) => `#${t}`).join(" ");

export async function tags(config: ClientConfig, project: string | undefined) {
	const data = await api<{ tags: { tag: string; sessions: number; last_ts: string }[] }>(config, `/x/tags${project === undefined ? "" : `?${new URLSearchParams({ project })}`}`, { timeoutMs: TIMEOUT_MS });
	return { data, text: data.tags.length === 0 ? `No session ${project === undefined ? "" : `of project ${project} `}has a tag yet. Give one with: extra-memory tag <id> <tag>`
		: data.tags.map((t) => `#${t.tag}  ${count(t.sessions, "session")}, last on ${t.last_ts.slice(0, 10)}`).join("\n") };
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
	if (done.size === 0) throw new InputError(`No session has the tag #${from}.\nSee all tags with: extra-memory tag`);
	return { data: { tag: from, to, sessions: done.size }, text: `#${from} is now #${to}, in ${count(done.size, "session")}.` };
}
