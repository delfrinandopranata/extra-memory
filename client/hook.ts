/**
 * Hook of Aider, Claude Code, Codex CLI, Hermes Agent, Open Interpreter, Copilot CLI, CodeBuddy Code, Deep Agents Code, droid, Crush, Gemini CLI, LLxprt Code, Qwen Code, Kimi Code, Mistral Vibe, goose, Grok Build, OpenHands CLI, Nanocoder and Cursor, also called by the plugins of Cline, gptme, opencode, Kilo Code, OpenClaw, Mastra Code, Pi and Oh My Pi. Never blocks or fails a session: every path exits 0.
 *   session-start  recent sessions + open lists of the cwd's project (becomes session context)
 *   prompt         searches past work for the prompt's distinctive words, returns the best hits
 *   tool           Grok Build only: gives the model what the other two found, with a tool call
 *   stop           stores what is new in this session, in a detached process
 * Registered by `cli/main.ts install`. Usage: bun client/hook.ts <session-start|prompt|tool|stop> [--client aider|cline|codebuddy|codex|copilot|crush|cursor|deepagents|droid|gemini|goose|gptme|grok-build|hermes|interpreter|kilo|kimi|letta|llxprt|mastracode|nanocoder|omp|openclaw|opencode|openhands|pi|qwen|vibe]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { byDue, dueNote } from "./due";
import { clineManifest, clineSession, clineSessionFiles } from "./cline";
import { isFromChannel } from "./codebuddy";
import { aiderFileOf } from "./aider";
import { crushFileOf } from "./crush";
import { deepagentsDb } from "./deepagents";
import { droidMeta } from "./droid";
import { gooseDb } from "./goose";
import { isGptmeSubagent } from "./gptme";
import { forgetOldForGrok, keepForGrok, takeForGrok } from "./grok";
import { hermesDir, isLocalHermes } from "./hermes";
import { api, currentAccount, loadConfig, projectAt } from "./common";
import { kimiText } from "./kimi";
import { isFromLettaChannel, lettaCloudEvents, lettaFile, lettaId, lettaTyped, type LettaTurn } from "./letta";
import { keepLlxprtTurn, llxprtFile, llxprtTyped, takeLlxprtTurns } from "./llxprt";
import { mastracodeDb } from "./mastracode";
import { cursorEvents, geminiEvents, opencodeEvents, putInOutbox, type CursorInput, type GeminiTurn, type OpencodeMessages } from "./outbox";
import { nanocoderFiles, nanocoderSession } from "./nanocoder";
import { isFirstPrompt, openhandsConversation, openhandsSessions } from "./openhands";
import { isRecallOff, keywords, recall, renderRecall } from "./recall";
import { startSessions } from "./start";

/** Open Interpreter is a fork of Codex. */
const isCodex = (client: string) => client === "codex" || client === "interpreter";
const CLIENTS = ["aider", "claude-code", "cline", "codebuddy", "codex", "copilot", "crush", "cursor", "deepagents", "droid", "gemini", "goose", "gptme", "grok-build", "hermes", "interpreter", "kilo", "kimi", "letta", "llxprt", "mastracode", "nanocoder", "omp", "openclaw", "opencode", "openhands", "pi", "qwen", "vibe"] as const;
type Client = (typeof CLIENTS)[number];
interface HookInput extends GeminiTurn, CursorInput, Pick<OpencodeMessages, "parent_id" | "messages">, Pick<LettaTurn, "agent_id"> { /** What a turn of Letta begins with. */ content?: unknown; transcript_path?: string; /** OpenHands has its own names for the prompt and the folder. */ message?: string | null; working_dir?: string | null; /** Grok: set in a subagent. */ subagentType?: string; /** Hermes: what belongs to the event. */ extra?: { user_message?: unknown; is_first_turn?: boolean; platform?: string } }
export interface ContextReply {
	project: string;
	/** Missing from an API before 2.36.0. */
	pinned?: { session_id: string; client?: string | null; last_ts: string; first_prompt: string | null; last_reply: string | null }[];
	sessions: { session_id: string; machine: string; account: string | null; client?: string | null; last_ts: string; first_prompt: string | null; last_reply: string | null;
		/** Missing from an API before 2.52.0. */
		files_changed?: number; files?: string[] }[];
	work_state: { list: string; state: Record<string, unknown>; items: Record<string, unknown>[] }[];
}

const oneLine = (s: string | null, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// Claude Code replaces SessionStart output over 10,000 characters with a short preview, which would drop the lists.
// Codex cuts it at about 2,500 tokens. Grok cuts at 10,000 characters too, and gets what the prompt brings up with it.
const MAX_CONTEXT = 9000, MAX_CONTEXT_CODEX = 7000;
/** Room for the lines after the sessions. */
const LAST_LINES = 250;
const MAX_ITEMS = 6;
/** Pins must leave room for the recent sessions and the lists. */
const MAX_PINNED = 3000, MAX_PIN = 600;

/** As many whole paths as fit in a short line. Long ones would crowd out the sessions and lists. */
const MAX_FILES = 120;
export function changedLine(files: string[] = [], total = files.length): string | null {
	const shown: string[] = [];
	for (const file of files.map((f) => f.replace(/\s+/g, " "))) {
		if ([...shown, file].join(", ").length > MAX_FILES) break;
		shown.push(file);
	}
	if (total === 0) return null;
	if (shown.length === 0) return `changed ${total} file${total === 1 ? "" : "s"}`;
	return `changed: ${shown.join(", ")}${total > shown.length ? ` and ${total - shown.length} more` : ""}`;
}

function renderPins(pinned: NonNullable<ContextReply["pinned"]>): string[] {
	const lines: string[] = [];
	let size = 0;
	for (const [i, s] of pinned.entries()) {
		const text = s.client === "note" ? oneLine(s.first_prompt, MAX_PIN)
			: `${oneLine(s.first_prompt, 160)}${s.last_reply ? `\n  last reply: ${oneLine(s.last_reply, MAX_PIN - 200)}` : ""}`;
		const line = `- ${s.last_ts.slice(0, 10)} ${text}`;
		if (size + line.length > MAX_PINNED) { lines.push(`- … ${pinned.length - i} more (context)`); break; }
		lines.push(line);
		size += line.length + 1;
	}
	return lines.length > 0 ? ["Pinned by the user:", ...lines] : [];
}

export function renderContext(ctx: ContextReply, max = MAX_CONTEXT): string {
	const head = [`# extra-memory: recent work in ${ctx.project} (times UTC)`];
	const pinned = ctx.pinned ?? [];
	head.push(...renderPins(pinned));
	let used = head.join("\n").length;
	const recent = ctx.sessions.filter((s) => !pinned.some((p) => p.session_id === s.session_id));
	if (pinned.length > 0 && recent.length > 0) head.push("", "Recent sessions:");
	for (const s of recent) {
		const who = [s.machine, s.client, s.account?.split("@")[0]].filter(Boolean).join(" · ");
		const changed = changedLine(s.files, s.files_changed);
		const block = [`- ${s.last_ts.slice(0, 16).replace("T", " ")} [${who}] ${oneLine(s.first_prompt, 160)}`,
			...(s.last_reply ? [`  last reply: ${oneLine(s.last_reply, 240)}`] : []), ...(changed ? [`  ${changed}`] : [])];
		used += block.join("\n").length + 1;
		if (used > max - LAST_LINES) break;
		head.push(...block);
	}
	const tail = ["", "Search past work with the extra-memory tools: search, then session for one session."];
	let size = [...head, ...tail].join("\n").length;
	const lists: string[] = [];
	for (const [i, l] of ctx.work_state.entries()) {
		const state = Object.entries(l.state).map(([k, v]) => `${k}=${oneLine(String(v), 80)}`).join(", ");
		const block = [`- ${l.list}${state ? `: ${oneLine(state, 240)}` : ""}`,
			...byDue(l.items).slice(0, MAX_ITEMS).map((item) => `  - [${item.status ?? "todo"}] ${oneLine(String(item.task), 140)}${dueNote(item)}`)];
		if (l.items.length > MAX_ITEMS) block.push(`  - … ${l.items.length - MAX_ITEMS} more`);
		const blockSize = block.join("\n").length + 1;
		if (size + blockSize > max) { lists.push(`- … ${ctx.work_state.length - i} more lists (work_state_read)`); break; }
		lists.push(...block);
		size += blockSize;
	}
	if (lists.length > 0) head.push("", "Open work_state lists, newest first (extra-memory tools: work_state_read, work_state_write):", ...lists);
	return [...head, ...tail].join("\n");
}

/** What the hook prints: Kimi Code gives a new session only what comes as JSON, and would pass on an empty object as text. Gemini CLI, Qwen Code, Mistral Vibe, Copilot CLI, OpenHands CLI and Cursor read only JSON, Codex wants JSON from a Stop hook, and the plugin of opencode and Kilo Code a sign that it worked. */
export function output(client: Client, mode: string, event: string | undefined, text: string | null): string | null {
	if (client === "gemini" || client === "llxprt" || client === "qwen") return JSON.stringify(text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {});
	if (client === "kimi" || client === "grok-build") return text && JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
	if (client === "vibe") return text && JSON.stringify({ hook_specific_output: { additional_context: text } });
	if (client === "hermes") return text && JSON.stringify({ context: text });
	if (client === "openhands") return text && JSON.stringify({ additionalContext: text });
	if (client === "copilot") return JSON.stringify(text ? { additionalContext: text } : {});
	if (client === "cursor") return JSON.stringify(text ? { additional_context: text } : {});
	return text ?? ((isCodex(client) || client === "opencode" || client === "kilo") && mode === "stop" ? "{}" : null);
}

async function textFor(mode: string, client: Client, input: HookInput): Promise<string | null> {
	const here = projectAt(input.cwd ?? input.workspace_roots?.[0] ?? process.cwd());
	const ingest = (...args: string[]) =>
		spawn(process.execPath, [join(import.meta.dir, "ingest.ts"), ...args], { stdio: "ignore", detached: true }).unref();
	// In a chat that Cline answers for others, what is recalled could reach someone else.
	if (client === "cline" && mode !== "stop" && !(await clineManifest(clineSession(input.session_id ?? "")))) return null;
	if (client === "letta" && mode !== "stop" && isFromLettaChannel(input.content)) return null;
	if (client === "codebuddy" && mode === "prompt" && isFromChannel(input.prompt ?? "")) return null;
	if (client === "droid" && mode !== "stop" && (await droidMeta(input.transcript_path ?? ""))?.parent) return null; // a subagent
	if (client === "grok-build" && (mode === "session-start" || mode === "prompt") && input.subagentType) return null;
	// Hermes also answers other people in messengers, and runs subagents.
	if (client === "hermes" && mode !== "stop" && !isLocalHermes(input.extra?.platform ?? "")) return null;
	if (client === "gptme" && mode !== "stop" && isGptmeSubagent(input.transcript_path ?? "")) return null;
	if (mode === "tool") return client === "grok-build" ? takeForGrok(input.session_id ?? "") : null;
	if (mode === "session-start") {
		if (client === "kimi") ingest("--recent"); // `kimi -p` ends without a Stop hook: store what such runs left
		const limit = startSessions();
		if (limit === 0) return null;
		const config = await loadConfig();
		const ctx = await api<ContextReply>(config, `/x/context?${new URLSearchParams({ ...here, limit: String(limit) })}`, { timeoutMs: 3000 });
		return ctx.sessions.length > 0 || (ctx.pinned ?? []).length > 0 || ctx.work_state.length > 0
			? renderContext(ctx, isCodex(client) || client === "grok-build" ? MAX_CONTEXT_CODEX : MAX_CONTEXT) : null;
	}
	if (mode === "prompt") {
		const words = keywords((client === "kimi" ? kimiText(input.prompt) : input.prompt ?? "").replace(/<hook_context>[\s\S]*?<\/hook_context>/g, ""));
		if (words.length < 2 || isRecallOff()) return null;
		// Short timeout: this runs before every prompt, so a slow or absent API must cost almost nothing.
		const { hits } = await recall(await loadConfig(), words, here, 1500, client === "nanocoder" ? nanocoderSession(input.session_id ?? "") ?? undefined : input.session_id);
		return hits.length > 0 ? renderRecall(hits, words) : null;
	}
	if (mode === "stop") {
		const events = client === "gemini" ? geminiEvents(input, input.transcript_path ? await Bun.file(input.transcript_path).text().catch(() => "") : "") : client === "opencode" || client === "kilo" ? opencodeEvents(input, client) : client === "cursor" ? cursorEvents(input) : client === "letta" && input.messages ? lettaCloudEvents(input, input.cwd ?? null) : null;
		if (client === "llxprt") {
			const session = input.session_id ?? "", file = await llxprtFile(session);
			if (input.hook_event_name !== "SessionEnd") await keepLlxprtTurn(input);
			else await putInOutbox(await takeLlxprtTurns(session, file));
			ingest(...(file ? ["--own", file] : []), "--recent");
		} else if (events) {
			await putInOutbox(events);
			ingest("--outbox");
		} else if (client === "cline" && input.session_id) {
			ingest("--own", ...await clineSessionFiles(input.session_id), "--recent");
		} else if (client === "aider") {
			const file = aiderFileOf(process.cwd());
			ingest(...(file ? ["--own", file] : []), "--recent");
		} else if (client === "crush") {
			const file = crushFileOf(input.cwd ?? "");
			ingest(...(file ? ["--own", file] : []), "--recent");
		} else if (client === "nanocoder") {
			// It has just saved this session, and a one-off run does not say which one it is.
			const saved = nanocoderFiles(Date.now() - 60_000);
			ingest(...(saved.length > 0 ? ["--own", ...saved] : []), "--recent");
		} else if (client === "goose") {
			ingest("--own", gooseDb(), "--recent");
		} else if (client === "deepagents") {
			ingest("--own", deepagentsDb(), "--recent");
		} else if (client === "mastracode") {
			ingest("--own", mastracodeDb(), "--recent");
		} else if (client === "hermes") {
			// Hermes gives its home folder on only when it is set, which a profile does.
			ingest("--own", join(hermesDir(), "state.db"), "--recent");
		} else if (client === "openhands") {
			const dir = openhandsConversation(input.session_id ?? "");
			const subagents = await Array.fromAsync(openhandsSessions(0, join(dir, "subagents")));
			ingest(...(existsSync(dir) ? ["--own", dir, ...subagents] : []), "--recent");
		} else if ((client === "vibe" || client === "openclaw") && input.transcript_path) {
			ingest("--own", input.transcript_path, "--recent");
		} else if (input.transcript_path?.endsWith(".jsonl")) {
			const account = client === "claude-code" ? await currentAccount() : null;
			ingest("--own", input.transcript_path, "--recent", ...(account ? ["--account", account] : []));
		}
	}
	return null;
}

if (import.meta.main) {
	const [mode = "", flag, name] = process.argv.slice(2);
	const client: Client = (flag === "--client" && CLIENTS.find((c) => c === name)) || "claude-code";
	let event: string | undefined, text: string | null = null;
	try {
		// Nanocoder tells a hook everything in its environment.
		const input = (client === "nanocoder" ? { session_id: process.env.NANOCODER_SESSION_ID, prompt: process.env.NANOCODER_PROMPT, cwd: process.env.NANOCODER_CWD }
			: client === "aider" ? {} // its input is the terminal, in which the person types
			: JSON.parse((await Bun.stdin.text()) || "{}")) as HookInput;
		event = input.hook_event_name;
		if (client === "letta" && input.conversation_id && input.agent_id) Object.assign(input, { session_id: lettaId(input.conversation_id, input.agent_id), prompt: lettaTyped(input.content), transcript_path: lettaFile(input.conversation_id, input.agent_id) });
		if (client === "openhands") Object.assign(input, { prompt: input.message ?? undefined, cwd: input.working_dir ?? undefined });
		if (client === "hermes" && typeof input.extra?.user_message === "string") input.prompt = input.extra.user_message;
		if (client === "llxprt") input.prompt = llxprtTyped(input.prompt);
		// OpenHands and Hermes pass no text of a session's start on to the model, so the first prompt brings it.
		const start = mode === "prompt" && (client === "openhands" ? await isFirstPrompt(input.session_id ?? "") : client === "hermes" && input.extra?.is_first_turn) ? await textFor("session-start", client, input).catch(() => null) : null;
		// Grok also runs the hooks of Claude Code and Cursor. It has its own.
		if (process.env.GROK_HOOK_EVENT && client !== "grok-build") process.exit(0);
		text = [start, await textFor(mode, client, input).catch((error) => { if (start) return null; throw error; })].filter(Boolean).join("\n\n") || null;
		if (client === "grok-build" && mode !== "tool") {
			const session = input.session_id ?? "";
			if (mode === "stop") await Promise.all([keepForGrok(session, "prompt", null), forgetOldForGrok()]);
			else if (!input.subagentType) await keepForGrok(session, mode === "prompt" ? "prompt" : "start", text);
			text = null;
		}
	} catch { /* memory must never break a session */ }
	const out = output(client, mode, event, text);
	if (out !== null) await Bun.write(Bun.stdout, `${out}\n`);
	process.exit(0);
}
