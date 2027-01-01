/** `extra-memory keep`: for how long sessions stay in the memory. */
import { api, type ClientConfig } from "../client/common";
import { warn } from "./print";
import { UsageError } from "./usage";

interface Counts { sessions: number; events: number; pinned: number; notes?: number; before: string }
/** Deleting takes a while in a large memory. */
const TIMEOUT_MS = 120_000;
const DAYS: Record<string, number> = { d: 1, w: 7, y: 365 };
const counts = (d: Counts) => `${d.sessions} sessions (${d.events} events)`;
const stay = (d: Counts) => `${d.pinned > 0 ? ` ${d.pinned} older ones are pinned, and stay.` : ""}${d.notes ? ` ${d.notes} older ones are your own notes, and stay.` : ""}`;

export async function keep(config: ClientConfig, given: string | undefined, { dryRun, force }: { dryRun: boolean; force: boolean }): Promise<{ data: unknown; text: string }> {
	const call = <T>(path: string, body?: unknown, method?: string) => api<T>(config, path, { body, method, timeoutMs: TIMEOUT_MS });
	if (given === undefined) {
		if (dryRun || force) throw new UsageError("--dry-run and --force need a time, such as keep 365d");
		const data = await call<{ days: number | null }>("/x/keep");
		return { data, text: data.days === null ? "Everything is kept. To delete old sessions by themselves: extra-memory keep 365d" : `Sessions are deleted ${data.days} days after their last work. To keep everything: extra-memory keep forever` };
	}
	if (given === "forever") {
		if (dryRun) return { data: { days: null, dry_run: true }, text: "Would keep everything from now on. What was deleted does not come back." };
		return { data: await call("/x/keep", { days: null }), text: "Everything is kept from now on. What was deleted does not come back." };
	}
	const match = given.match(/^(\d{1,5})([dwy])$/), days = match ? Number(match[1]) * DAYS[match[2]] : 0;
	if (days < 1 || days > 36_500) throw new UsageError(`the time must be like 365d, 52w or 2y, or forever, not "${given}"`);
	if (!dryRun && !force && !process.stdin.isTTY) throw new UsageError("keep asks before it deletes, and there is no terminal to ask in. Add --force to skip the question");
	if (dryRun || !force) {
		await call("/x/keep"); // an older memory has no such setting: say so before anyone answers a question
		const old = await call<Counts>(`/x/sessions?${new URLSearchParams({ project: "*", before: `${days}d`, dry_run: "true" })}`, undefined, "DELETE");
		const text = `${counts(old)} of every project had no work in the last ${days} days.${stay(old)}`;
		if (dryRun) return { data: { days, dry_run: true, ...old }, text: `Would delete, now and then every hour, what is older than ${days} days.\n${text}` };
		warn(text);
		if (!confirm(`Delete them for good, and from now on every session ${days} days after its last work? This cannot be undone.`)) return { data: { days: null, deleted: null }, text: "Nothing was changed." };
	}
	const data = await call<{ days: number; deleted: Counts }>("/x/keep", { days });
	return { data, text: `Sessions are deleted ${days} days after their last work, from now on. Deleted now: ${counts(data.deleted)}.${stay(data.deleted)}\nTheir transcripts and existing backups still hold them. To stop this: extra-memory keep forever` };
}
