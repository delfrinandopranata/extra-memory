/** What a prompt would bring up from memory, and the switch for it on this machine. */
import { mkdir, rm } from "node:fs/promises";
import { STATE_DIR, type ClientConfig } from "../client/common";
import { isRecallOff, keywords, recall, RECALL_OFF, renderRecall } from "../client/recall";
import { UsageError } from "./usage";

const OFF = "Prompts bring up nothing on this machine. To change that: extra-memory recall --on";
const ON = "Prompts bring up matching past sessions on this machine. To stop that: extra-memory recall --off";

export async function recallCommand(config: ClientConfig, args: string[], where: Record<string, string>, set: { on?: boolean; off?: boolean }) {
	if (set.on && set.off) throw new UsageError("give --on or --off, not both");
	if ((set.on || set.off) && args.length > 0) throw new UsageError("give a prompt, or --on or --off, not both");
	if (set.off) {
		await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
		await Bun.write(RECALL_OFF, "");
	}
	if (set.on) await rm(RECALL_OFF, { force: true });
	const on = !isRecallOff();
	if (args.length === 0) return { data: { on }, text: on ? ON : OFF };

	const words = keywords(args.join(" "));
	const { hits, errors } = await recall(config, words, where, 10_000);
	if (errors.length > 0) throw errors[0];
	const result = words.length < 2 ? "Nothing is searched: a prompt needs at least two distinctive words."
		: `Searched for: ${words.join(", ")}\n\n${hits.length > 0 ? renderRecall(hits, words) : "Nothing matches at least two of these words."}`;
	return { data: { on, words, results: hits }, text: on ? result : `${result}\n\n${OFF}` };
}
