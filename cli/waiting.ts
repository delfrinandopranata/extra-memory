/** Sessions of this machine that the memory does not have yet. Hooks send them in the background, where nobody sees an error. */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { STATE_DIR } from "../client/common";

/** Sending can take a while, or be under way right now. */
const PATIENCE = 10 * 60_000;
const at = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const changed = (file: string) => stat(file).then((s) => s.mtimeMs, () => null);

export async function checkWaiting(dir = STATE_DIR, now = Date.now()): Promise<{ turns: number; problems: string[]; /** The flags of client/ingest.ts that store them. */ fixes: string[] }> {
	const problems: string[] = [], fixes: string[] = [], outbox = join(dir, "outbox");
	const files = (await readdir(outbox).catch(() => [] as string[])).filter((name) => name.endsWith(".json"));
	const times = (await Promise.all(files.map((name) => changed(join(outbox, name))))).filter((time) => time !== null);
	const oldest = Math.min(...times);
	if (times.length > 0 && now - oldest > PATIENCE) {
		problems.push(`${times.length} finished ${times.length === 1 ? "turn waits" : "turns wait"} to be stored, the oldest since ${at(oldest)}. Send them, or see what is wrong, with: bun client/ingest.ts --outbox`);
		fixes.push("--outbox");
	}
	// A pass writes recent.stamp when it starts, and its start time to recent.ok when it stored everything.
	const started = await changed(join(dir, "recent.stamp"));
	const stored = Number(await Bun.file(join(dir, "recent.ok")).text().catch(() => "")) || 0;
	if (started !== null && now - started > PATIENCE && started - stored > 5000) {
		problems.push(`Not all sessions were stored at ${at(started)}. Store them, or see what is wrong, with: bun client/ingest.ts --recent`);
		fixes.push("--recent");
	}
	return { turns: times.length, problems, fixes };
}
