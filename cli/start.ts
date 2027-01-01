/** `extra-memory start`: shows what a new AI session gets, and sets how much that is on this machine. */
import { mkdir, rm } from "node:fs/promises";
import { api, STATE_DIR, type ClientConfig } from "../client/common";
import { type ContextReply, renderContext } from "../client/hook";
import { DEFAULT_START, MAX_START, START, startSessions } from "../client/start";
import { UsageError } from "./usage";

const says = (n: number) => (n === 0 ? "New AI sessions on this machine get nothing from the memory. To change that: extra-memory start on"
	: `New AI sessions on this machine get the pinned sessions, the ${n === 1 ? "newest session" : `${n} newest sessions`} and the open lists of their project.`);

export async function start(config: ClientConfig, wanted: string | undefined, where: Record<string, string>) {
	if (wanted !== undefined) {
		const n = wanted === "on" ? DEFAULT_START : wanted === "off" ? 0 : /^\d{1,2}$/.test(wanted) ? Number(wanted) : -1;
		if (n < 0 || n > MAX_START || (n === 0 && wanted !== "off")) throw new UsageError(`usage: extra-memory start [1 to ${MAX_START} | on | off]`);
		await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
		if (wanted === "on") await rm(START, { force: true }); else await Bun.write(START, `${n}\n`);
		return { data: { sessions: n }, text: says(n) };
	}
	const n = startSessions();
	const context = await api<ContextReply>(config, `/x/context?${new URLSearchParams({ ...where, limit: String(n || DEFAULT_START) })}`, { timeoutMs: 10_000 });
	const empty = context.sessions.length === 0 && (context.pinned ?? []).length === 0 && context.work_state.length === 0;
	const text = n === 0 || empty ? null : renderContext(context);
	return { data: { sessions: n, project: context.project, characters: text?.length ?? 0, text },
		text: n === 0 ? says(n) : text === null ? `${says(n)}\nProject ${context.project} has nothing to show yet.` : `${says(n)}\nIn project ${context.project} that is this text, of ${text.length} characters:\n\n${text}` };
}
