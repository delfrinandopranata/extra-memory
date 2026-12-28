/** What every reader produces: one event per prompt, reply or tool call. */
export { MACHINE } from "./common";

export const MAX_REPLY = 8000;
export const MAX_TOOL = 1500;
export const MAX_PROMPT = 20000;

export interface XmEvent {
	uuid: string; session_id: string; ts: string; kind: "prompt" | "reply" | "tool";
	tool: string | null; text: string; project: string; cwd: string | null; machine: string; account?: string | null;
	/** The AI tool that ran the session, such as claude-code, codex, copilot or gemini. */
	client?: string | null;
}

/** Cuts to n UTF-16 units without leaving half an emoji (Postgres rejects a lone surrogate). */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "")}…` : s);
