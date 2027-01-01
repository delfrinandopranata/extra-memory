/** `extra-memory tag`: words that group sessions, across projects and machines. */
import { api, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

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
