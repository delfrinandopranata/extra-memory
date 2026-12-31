/** `extra-memory redact`: removes known secrets, or one text that a person names, from what is already stored. */
import { api, type ClientConfig } from "../client/common";
import { warn } from "./print";
import { UsageError } from "./usage";

interface Counts { scanned: number; events: number; list_entries: number }

async function pass(config: ClientConfig, text: string | undefined, dry_run: boolean): Promise<Counts> {
	const sum: Counts = { scanned: 0, events: 0, list_entries: 0 };
	for (let after: string | null | undefined; after !== null;) {
		const batch: Counts & { next: string | null; chosen?: boolean } = await api(config, "/x/redact", { body: { after, dry_run, text }, timeoutMs: 60_000 });
		// A memory from before 2.40.0 passes over `text`, and looks for known secrets.
		if (text !== undefined && !batch.chosen) throw new Error("The memory is an older version, which cannot remove a chosen text. Update its host first with: extra-memory update");
		for (const key of ["scanned", "events", "list_entries"] as const) sum[key] += batch[key];
		after = batch.next;
	}
	return sum;
}

const counts = (n: Counts) => `${n.events} events and ${n.list_entries} list entries`;

export async function redactStored(config: ClientConfig, words: string[], dryRun: boolean, force: boolean, input: () => Promise<string> = () => Bun.stdin.text()) {
	const piped = words.length === 1 && words[0] === "-";
	if (!dryRun && !force && (piped || !process.stdin.isTTY)) {
		throw new UsageError(`redact asks before it changes anything, and ${piped ? "the text takes the place of your answer" : "there is no terminal to ask in"}. Add --force to skip the question`);
	}
	const text = words.length === 0 ? undefined : piped ? (await input()).replace(/\r?\n$/, "") : words.join(" ");
	if (text !== undefined && text.trim().length < 4) throw new UsageError("the text to remove must have at least 4 characters");
	const what = text === undefined ? "Secrets" : "The text";
	// With a chosen text also count first with --force: an older memory would change something else.
	if (dryRun || !force || text !== undefined) {
		const found = await pass(config, text, true);
		const line = `${what} ${text === undefined ? "found in" : "is in"} ${counts(found)}, of ${found.scanned} events.`;
		if (dryRun || found.events + found.list_entries === 0) return { data: { ...found, dry_run: true }, text: line };
		if (!force) {
			warn(line);
			if (!confirm("Remove them for good? This cannot be undone.")) return { data: { ...found, dry_run: true }, text: "Nothing was changed." };
		}
	}
	const done = await pass(config, text, false);
	return { data: { ...done, dry_run: false }, text: text === undefined
		? `Removed secrets from ${counts(done)}. Transcripts and existing backups still hold them, so change those passwords and tokens.`
		: `Removed the text from ${counts(done)}. Transcripts and existing backups still hold it, and new work that contains it is stored again.` };
}
