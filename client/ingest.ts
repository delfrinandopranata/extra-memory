/**
 * Ingests session files of Claude Code (~/.claude/projects), Codex CLI (~/.codex/sessions), Open Interpreter (~/.openinterpreter/sessions), Copilot CLI
 * (~/.copilot/session-state), Cline (~/.cline/data/sessions), CodeBuddy Code (~/.codebuddy/projects), droid (~/.factory/sessions), Crush (.crush/crush.db in each project), Aider (.aider.chat.history.md in each project), goose (~/.local/share/goose/sessions), gptme (~/.local/share/gptme/logs), Hermes Agent (~/.hermes/state.db), Mastra Code (~/.local/share/mastracode/mastra.db), Deep Agents Code (~/.deepagents/.state/sessions.db), Grok Build (~/.grok/sessions), OpenHands CLI (~/.openhands/conversations), Qwen Code (~/.qwen/projects), Kimi Code (~/.kimi-code/sessions), Pi (~/.pi/agent/sessions), Oh My Pi (~/.omp/agent/sessions), nanobot (~/.nanobot/sessions), Nanocoder (~/.local/share/nanocoder/sessions), Xum (~/.xum/sessions) and Mistral Vibe (~/.vibe/logs/session) and the threads of Zed and OpenClaw into extra-memory, and sends the outbox of Gemini CLI. No AI: prompts, replies and tool calls are stored as they are (compacted). Incremental per file by byte offset; idempotent by event id,
 * so overlapping runs, synced copies of the same transcript and re-runs never duplicate anything.
 *
 * Usage: bun client/ingest.ts --help
 */
import { existsSync } from "node:fs";
import { readdir, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { parseArgs } from "node:util";
import { clineEvents, clineFiles, isClineFile, isClineSubagent } from "./cline";
import { codebuddyEvents, codebuddyParent, codebuddySessions, isCodebuddyFile } from "./codebuddy";
import { codexEvents, codexMeta, codexSessions, interpreterSessions, isCodexFile } from "./codex";
import { api, loadConfig, MACHINE, projectOf, STATE_DIR, type ClientConfig } from "./common";
import { copilotEvents, copilotMeta, copilotSessions, isCopilotFile } from "./copilot";
import { clip, MAX_PROMPT, MAX_REPLY, MAX_TOOL, sendEvents, type XmEvent } from "./events";
import { aiderFiles, isAiderFile, readAider, rememberAider } from "./aider";
import { crushFiles, crushMessages, isCrushFile } from "./crush";
import { disconnected } from "./disconnected";
import { droidEvents, droidMeta, droidSessions, isDroidFile } from "./droid";
import { gooseFiles, gooseMessages, isGooseFile } from "./goose";
import { gptmeEvents, gptmeFiles, isGptmeFile } from "./gptme";
import { grokEvents, grokMeta, grokSessions, isGrokFile } from "./grok";
import { hermesFiles, hermesMessages, isHermesFile } from "./hermes";
import { isKimiFile, kimiEvents, kimiMeta, kimiSessions } from "./kimi";
import { isOpenclawFile, openclawFiles, openclawSessions } from "./openclaw";
import { isLettaFile, lettaEvents, lettaMeta, lettaSessions } from "./letta";
import { isOpenhandsDir, openhandsCounts, openhandsNew, openhandsSessions } from "./openhands";
import { isNanocoderFile, nanocoderEvents, nanocoderFiles } from "./nanocoder";
import { sendOutbox } from "./outbox";
import { isLlxprtFile, llxprtEvents, llxprtMeta, llxprtSessions } from "./llxprt";
import { deepagentsFiles, deepagentsMessages, isDeepagentsFile } from "./deepagents";
import { isMastracodeFile, mastracodeFiles, mastracodeMessages } from "./mastracode";
import { isNanobotFile, nanobotFiles, nanobotMessages } from "./nanobot";
import { isPiFile, ompSessions, piEvents, piMeta, piSessions } from "./pi";
import { isQwenFile, qwenEvents, qwenSessions } from "./qwen";
import { isVibeSession, vibeChanged, vibeEvents, vibeSessions } from "./vibe";
import type { TokenCount } from "../server/event";
import { claudeTokens, codebuddyTokens, codexTokens, copilotTokens, droidTokens, grokTokens, kimiTokens, lettaTokens, openhandsTokens, piTokens, qwenTokens, sendTokens } from "./tokens";
import { isXumFile, xumEvents, xumFiles } from "./xum";
import { QUIET_MS, zedEvents, zedRows, zedThreads } from "./zed";

const PROJECTS = join(homedir(), ".claude", "projects");
const STATE_FILE = join(STATE_DIR, "ingest-state.json");
const CHUNK_BYTES = 32 * 1024 * 1024;
/** Two parts of an answer can be written out of order. */
const OVERLAP_MS = 10 * 60_000;

type Block = { type?: string; text?: string; name?: string; input?: unknown };
interface Line {
	type?: string; uuid?: string; sessionId?: string; timestamp?: string; cwd?: string; isMeta?: boolean; isSidechain?: boolean;
	message?: { content?: string | Block[] };
	attachment?: { type?: string; prompt?: unknown };
}

const HARNESS_BLOCK = /<(system-reminder|task-notification|local-command-(?:stdout|stderr|caveat)|ci-monitor-event)>[\s\S]*?<\/\1>/g;

/** What the person typed: harness blocks removed, a slash command as "/name args", a bare /clear dropped. */
export function userText(raw: string): string | null {
	const text = raw.replace(HARNESS_BLOCK, "").trim();
	const name = text.match(/<command-name>\s*([^<]*?)\s*<\/command-name>/)?.[1];
	if (name === undefined) return text || null;
	const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1].trim() ?? "";
	if (!args && name === "/clear") return null;
	return args ? `${name} ${args}` : name;
}

/** One transcript line -> zero or more events (thinking, tool results, harness text and system lines are skipped). */
export function eventsOf(line: Line): XmEvent[] {
	if (!line.uuid || !line.sessionId || !line.timestamp || line.isMeta) return [];
	const base = { session_id: line.sessionId, ts: line.timestamp, project: projectOf(line.cwd), cwd: line.cwd ?? null, machine: MACHINE, client: "claude-code" };
	// A prompt typed while Claude is working is written as a queued_command attachment, not a user line.
	if (line.type === "attachment") {
		const a = line.attachment;
		const text = a?.type === "queued_command" && typeof a.prompt === "string" ? userText(a.prompt) : null;
		return text ? [{ ...base, uuid: line.uuid, kind: "prompt", tool: null, text: clip(text, MAX_PROMPT) }] : [];
	}
	if (line.type !== "user" && line.type !== "assistant") return [];
	const user = line.type === "user";
	const textEvent = (uuid: string, raw: string): XmEvent | null => {
		// Subagent lines carry the parent's sessionId: searchable as tool output, never the session's prompt or reply.
		if (line.isSidechain) return raw.trim() ? { ...base, uuid, kind: "tool", tool: "subagent", text: clip(raw, MAX_REPLY) } : null;
		const text = user ? userText(raw) : raw.trim() ? raw : null;
		if (!text) return null;
		return { ...base, uuid, kind: user ? "prompt" : "reply", tool: null, text: clip(text, user ? MAX_PROMPT : MAX_REPLY) };
	};
	const content = line.message?.content;
	if (typeof content === "string") {
		const event = user ? textEvent(line.uuid, content) : null;
		return event ? [event] : [];
	}
	if (!Array.isArray(content)) return [];
	const out: XmEvent[] = [];
	content.forEach((block, i) => {
		const uuid = `${line.uuid}:${i}`;
		if (block?.type === "text" && typeof block.text === "string") {
			const event = textEvent(uuid, block.text);
			if (event) out.push(event);
		} else if (block?.type === "tool_use" && !user) {
			out.push({ ...base, uuid, kind: "tool", tool: block.name ?? "unknown", text: clip(JSON.stringify(block.input ?? {}), MAX_TOOL) });
		}
	});
	return out;
}

/** `model` is the one that Codex named last, for the counts of tokens after it. `counted` says if the tokens before `offset` were counted: false when the memory was too old. */
type State = Record<string, { offset: number; size: number; model?: string; counted?: boolean }>;

async function loadState(): Promise<State> {
	try { return await Bun.file(STATE_FILE).json() as State; } catch { return {}; }
}

async function saveState(state: State): Promise<void> {
	const tmp = `${STATE_FILE}.${process.pid}.tmp`;
	await Bun.write(tmp, JSON.stringify(state));
	await rename(tmp, STATE_FILE);
}

/** Transcripts of claude-mem's own AI runs (observer, My Work) are machine chatter, not work: never ingested. */
export const SKIP_DIRS = /claude-mem-observer-sessions|extra-memory-replica|claude-mem-work-view|\.claude-mem\//;

async function* transcripts(dir: string, sinceMs: number): AsyncGenerator<string> {
	for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
		const path = join(dir, entry.name);
		if (SKIP_DIRS.test(path)) continue;
		if (entry.isDirectory()) yield* transcripts(path, sinceMs);
		else if (!entry.name.endsWith(".jsonl")) continue;
		// A transcript can be deleted mid-walk (Claude Code's cleanup): skip it rather than abort the run.
		else if (sinceMs === 0 || ((await stat(path).catch(() => null))?.mtimeMs ?? -1) >= sinceMs) yield path;
	}
}

const claudeReader = (raw: string) => eventsOf(JSON.parse(raw) as Line);

/** How to read one line of this file. Null when the file does not have its complete first line yet. */
async function readerOf(path: string): Promise<((raw: string) => XmEvent[]) | null> {
	if (isCodexFile(path)) { const meta = await codexMeta(path); return meta && ((raw) => codexEvents(raw, meta)); }
	if (isCopilotFile(path)) { const meta = await copilotMeta(path); return meta && ((raw) => copilotEvents(raw, meta)); }
	if (isCodebuddyFile(path)) return (raw) => codebuddyEvents(raw, path);
	if (isDroidFile(path)) { const meta = await droidMeta(path); return meta && ((raw) => droidEvents(raw, meta)); }
	if (isQwenFile(path)) return qwenEvents;
	if (isGrokFile(path)) { const meta = await grokMeta(path); return meta && ((raw) => grokEvents(raw, meta)); }
	if (isKimiFile(path)) { const meta = await kimiMeta(path); return meta && ((raw) => kimiEvents(raw, meta)); }
	if (isLettaFile(path)) { const meta = await lettaMeta(path); return meta && ((raw) => lettaEvents(raw, meta)); }
	if (isLlxprtFile(path)) { const meta = await llxprtMeta(path); return meta && ((raw) => llxprtEvents(raw, meta)); }
	if (isPiFile(path)) { const meta = await piMeta(path); return meta && ((raw) => piEvents(raw, meta)); }
	return claudeReader;
}

/** How to count the tokens in one line of this file. Null for a tool whose files do not say it, or not in a known way. `model` is what the lines before said: for Codex the model named last, for Copilot CLI the sums so far. */
async function counterOf(path: string, model: string | null): Promise<{ count: (raw: string) => TokenCount | TokenCount[] | null; model?: () => string | null } | null> {
	if (isCodexFile(path)) {
		const meta = await codexMeta(path);
		return meta && { count(raw) { const read = codexTokens(raw, meta, model); model = read.model; return read.count; }, model: () => model };
	}
	if (isPiFile(path)) { const meta = await piMeta(path); return meta && { count: (raw) => piTokens(raw, meta) }; }
	if (isLettaFile(path)) { const meta = await lettaMeta(path); return meta && { count: (raw) => (meta.sub ? null : lettaTokens(raw, meta)) }; }
	if (isCodebuddyFile(path)) return { count: (raw) => codebuddyTokens(raw, codebuddyParent(path)) };
	if (isQwenFile(path)) return { count: qwenTokens };
	if (isKimiFile(path)) { const meta = await kimiMeta(path); return meta && { count: (raw) => kimiTokens(raw, meta.session) }; }
	if (isGrokFile(path)) { const meta = await grokMeta(path); return meta && { count: (raw) => grokTokens(raw, meta.session) }; }
	if (isCopilotFile(path)) {
		const meta = await copilotMeta(path);
		return meta && { count(raw) { const read = copilotTokens(raw, meta.session, model); model = read.sums; return read.counts; }, model: () => model };
	}
	return await readerOf(path) === claudeReader ? { count: claudeTokens } : null;
}

/** droid writes them after the session's own file, so they can be new when that is not. */
async function sendDroidTokens(config: ClientConfig, path: string, state: State): Promise<void> {
	const file = path.replace(/\.jsonl$/, ".settings.json"), key = state[path], at = (await stat(file).catch(() => null))?.mtimeMs, meta = await droidMeta(path);
	if (!key || !at || !meta || key.model === String(at)) return;
	let counts: TokenCount[];
	try { counts = droidTokens(await Bun.file(file).text(), meta.session, meta.parent ?? meta.session, at); } catch { return; } // being written
	await sendTokens(config, counts);
	key.model = String(at);
}

/** Sends the new complete lines of one file; returns events sent. State advances only after the API accepted them. */
export async function ingestFile(config: ClientConfig, path: string, state: State, own = false, account: string | null = null): Promise<number> {
	if (SKIP_DIRS.test(path)) return 0;
	const { size } = await stat(path);
	let offset = state[path]?.offset ?? 0;
	if (size < offset) offset = 0; // file was rewritten
	const parse = await readerOf(path);
	if (parse === null) return 0;
	let counter = await counterOf(path, state[path]?.model ?? null);
	let counted = state[path]?.counted ?? true;
	if (counter && state[path]?.counted === undefined) offset = 0; // read before tokens were counted: the API leaves out the events that it has
	if (counter?.model && offset === 0) counter = await counterOf(path, null);
	let sent = 0, length = CHUNK_BYTES;
	while (offset < size) {
		// Offsets are counted in raw bytes: decoding first would shift them on invalid UTF-8 (each bad byte becomes 3).
		const chunk = await Bun.file(path).slice(offset, Math.min(size, offset + length)).bytes();
		const end = chunk.lastIndexOf(0x0a);
		if (end < 0) {
			if (offset + length >= size) break; // trailing partial line: wait for the writer
			length *= 2; // a line with large pictures
			continue;
		}
		const complete = new TextDecoder().decode(chunk.subarray(0, end + 1));
		const events: XmEvent[] = [], found: TokenCount[] = [];
		for (const raw of complete.split("\n")) {
			if (!raw.trim()) continue;
			try { events.push(...parse(raw).map((e) => (own ? { ...e, account } : e))); } catch { /* corrupt line: skip, never block the file */ }
			try { const count = counter?.count(raw); if (count) found.push(...[count].flat()); } catch { /* the same */ }
		}
		sent += await sendEvents(config, events, own);
		if (!await sendTokens(config, found)) counted = false;
		offset += end + 1;
		length = CHUNK_BYTES;
		state[path] = { offset, size, ...(counter?.model?.() ? { model: counter.model()! } : {}), ...(counter ? { counted } : {}) };
	}
	if (isDroidFile(path)) await sendDroidTokens(config, path, state);
	return sent;
}

/** Sends the threads of Zed that changed. The last turn waits until it is finished; the state keeps up to which change a thread is stored. */
export async function ingestZed(config: ClientConfig, state: State, since: number, file = zedThreads(), now = Date.now()): Promise<number> {
	let sent = 0;
	for (const row of zedRows(since, file)) {
		const key = `zed:${row.id}`, changed = Date.parse(row.updated_at);
		if (state[key]?.offset === changed) continue;
		const finished = now - changed >= QUIET_MS;
		let events: XmEvent[];
		try { events = zedEvents(row, finished); } catch (error) { console.error(`skipped thread ${row.id} of Zed: ${(error as Error).message}`); continue; }
		sent += await sendEvents(config, events, true);
		if (finished) state[key] = { offset: changed, size: 0 };
	}
	return sent;
}

/** Sends what is new in one session of Mistral Vibe. The state keeps the newest change that is stored and the time of its files. */
export async function ingestVibe(config: ClientConfig, dir: string, state: State, own = false): Promise<number> {
	const key = `vibe:${basename(dir)}`, changed = await vibeChanged(dir);
	if (changed === null || state[key]?.size === changed) return 0;
	const { events, newest, tokens } = await vibeEvents(dir, (state[key]?.offset ?? 0) - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	if (tokens) await sendTokens(config, [tokens]);
	state[key] = { offset: Math.max(newest, state[key]?.offset ?? 0), size: changed };
	return sent;
}

/** How far a file was read. Nothing for one that was read before its tokens were counted: it is read once more, and the API leaves out the events that it has. */
const countedState = (state: State, path: string) => (state[path]?.counted ? state[path] : undefined);

/** Cline and Oh My Pi save the end of an answer only after their plugins ran. */
const SAVES_MS = 1500;

/** Sends what is new in one messages file of Cline. The state keeps the newest message that is stored and the time of the file. */
export async function ingestCline(config: ClientConfig, path: string, state: State, own = false, wait = own && !isClineSubagent(path) ? SAVES_MS : 0): Promise<number> {
	await Bun.sleep(wait);
	const { mtimeMs } = await stat(path), before = countedState(state, path);
	if (before?.size === mtimeMs) return 0;
	const { events, newest } = await clineEvents(path, (before?.offset ?? 0) - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	state[path] = { offset: Math.max(newest, before?.offset ?? 0), size: mtimeMs, counted: true };
	return sent;
}

/** Sends what is new in one chat of Xum. The state keeps the newest message that is stored and the time of the file. */
export async function ingestXum(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const { mtimeMs } = await stat(file), before = state[file];
	if (before?.size === mtimeMs) return 0;
	const { events, newest } = await xumEvents(file, (before?.offset ?? 0) - OVERLAP_MS, before?.size);
	const sent = await sendEvents(config, events, own);
	state[file] = { offset: Math.max(newest, before?.offset ?? 0), size: mtimeMs };
	return sent;
}

/** Sends one session of Nanocoder when it was saved again. The API leaves out what it has. */
export async function ingestNanocoder(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const { mtimeMs } = await stat(file);
	if (state[file]?.size === mtimeMs) return 0;
	const sent = await sendEvents(config, nanocoderEvents(await Bun.file(file).text(), mtimeMs), own);
	state[file] = { offset: 0, size: mtimeMs };
	return sent;
}

/** Sends one chat of gptme when it changed. gptme can write the whole file again, so it is read from its start. */
export async function ingestGptme(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const { mtimeMs } = await stat(file);
	if (countedState(state, file)?.size === mtimeMs) return 0;
	const sent = await sendEvents(config, gptmeEvents(file), own);
	state[file] = { offset: 0, size: mtimeMs, counted: true };
	return sent;
}

/** Sends what is new in the database of one project of Crush. */
export async function ingestCrush(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = state[file]?.offset ?? 0, { events, newest } = crushMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	state[file] = { offset: Math.max(before, newest), size: 0 };
	return sent;
}

/** Sends what is new in the chat history of Aider in one project. The state keeps how many events it had. */
export async function ingestAider(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	await rememberAider(file);
	const { size } = await stat(file), events = readAider(file), before = state[file];
	// A smaller file was shortened or begun again.
	const sent = await sendEvents(config, before && size >= before.size ? events.slice(before.offset) : events, own);
	state[file] = { offset: events.length, size };
	return sent;
}

/** Sends what is new in the database of goose. */
export async function ingestGoose(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = state[file]?.offset ?? 0, { events, newest } = gooseMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	state[file] = { offset: Math.max(before, newest), size: 0 };
	return sent;
}

/** Sends what is new in one database of Hermes Agent. */
export async function ingestHermes(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = countedState(state, file)?.offset ?? 0, { events, counts, newest } = hermesMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	await sendTokens(config, counts);
	state[file] = { offset: Math.max(before, newest), size: 0, counted: true };
	return sent;
}

/** Sends what is new in one database of nanobot. */
export async function ingestNanobot(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = state[file]?.offset ?? 0, { events, newest } = nanobotMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	state[file] = { offset: Math.max(before, newest), size: 0 };
	return sent;
}

/** Sends what is new in the database of Deep Agents Code. */
export async function ingestDeepagents(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = countedState(state, file)?.offset ?? 0, { events, newest } = deepagentsMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	state[file] = { offset: Math.max(before, newest), size: 0, counted: true };
	return sent;
}

/** Sends what is new in the database of Mastra Code. */
export async function ingestMastracode(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = countedState(state, file)?.offset ?? 0, { events, counts, newest } = mastracodeMessages(file, before - OVERLAP_MS);
	const sent = await sendEvents(config, events, own);
	await sendTokens(config, counts);
	state[file] = { offset: Math.max(before, newest), size: 0, counted: true };
	return sent;
}

/** Sends what is new in one conversation of the OpenHands CLI. The state keeps the number of the next event. */
export async function ingestOpenhands(config: ClientConfig, dir: string, state: State, own = false): Promise<number> {
	const { events, next } = await openhandsNew(dir, countedState(state, dir)?.offset ?? 0);
	const sent = await sendEvents(config, events, own);
	await sendTokens(config, await openhandsCounts(dir));
	state[dir] = { offset: next, size: 0, counted: true };
	return sent;
}

/** Sends what is new in the sessions of one agent of OpenClaw. The state keeps the newest message that is stored. */
export async function ingestOpenclaw(config: ClientConfig, file: string, state: State, own = false): Promise<number> {
	const before = countedState(state, file)?.offset ?? 0;
	let sent = 0, newest = before;
	for (const session of openclawSessions(file, before - OVERLAP_MS)) {
		sent += await sendEvents(config, session.events, own);
		newest = Math.max(newest, session.newest);
	}
	state[file] = { offset: newest, size: 0, counted: true };
	return sent;
}

/**
 * A memory that was restored from a backup misses what this machine sent after it, although the state says it was sent. So the state
 * starts again, once for each restore, and the next passes go back to `since`. The mark is part of the state: an older
 * state that another pass writes over it has no mark, and it starts again.
 */
export async function afterRestore(config: ClientConfig, state: State, recentOk = RECENT_OK): Promise<State> {
	// A memory from before 2.18.0 does not know the question, and one that does not answer is reported by what follows.
	const { restored } = await api<{ restored: { id: string; since: string } | null }>(config, "/x/restored").catch(() => ({ restored: null }));
	if (restored === null || state[`restored:${restored.id}`]) return state;
	const since = Date.parse(restored.since) || 1, lastOk = Number(await Bun.file(recentOk).text().catch(() => "")) || Infinity;
	await Bun.write(recentOk, String(Math.min(since, lastOk)));
	return { [`restored:${restored.id}`]: { offset: since, size: 0 } };
}

const RECENT_MS = 2 * 3_600_000;
const RECENT_STAMP = join(STATE_DIR, "recent.stamp");
// Start time of the last --recent pass with no failures; the next pass reaches back to it, so sends that failed while
// the API was unreachable (Mac asleep, tunnel down) are retried however long the outage was.
/** Start time of the last pass that stored everything. */
export const RECENT_OK = join(STATE_DIR, "recent.ok");
let recentPassStart: number | null = null;

/** True when no other --recent pass started in the last minute (many sessions stop at once). */
async function claimRecentPass(): Promise<boolean> {
	const last = await stat(RECENT_STAMP).then((s) => s.mtimeMs, () => 0);
	if (Date.now() - last < 60_000) return false;
	await Bun.write(RECENT_STAMP, String(process.pid));
	return true;
}

async function recentSinceMs(): Promise<number> {
	const lastOk = Number(await Bun.file(RECENT_OK).text().catch(() => ""));
	const window = Date.now() - RECENT_MS;
	return lastOk > 0 ? Math.min(window, lastOk - 60_000) : window;
}

const HELP = `Store Claude Code, Codex CLI, Copilot CLI, Aider, Cline, CodeBuddy Code, Deep Agents Code, droid, Crush, goose, gptme, Grok Build, OpenHands CLI, Qwen Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Pi, Oh My Pi, Open Interpreter, Mistral Vibe, nanobot, Nanocoder, OpenClaw, Xum and Zed sessions in extra-memory. Safe to repeat: nothing is stored twice.

Usage: bun client/ingest.ts [flags] [file.jsonl ...]

Examples:
  bun client/ingest.ts --since-days 3
  bun client/ingest.ts --all

Flags:
  --since-days <n>   Transcripts changed in the last n days
  --all              Every transcript (first backfill)
  --recent           Transcripts changed since the last clean pass, at least the last 2 hours; at most once a minute
  --own              The given files ran on this machine: its label replaces the one from a synced copy
  --outbox           What Gemini CLI's hook left to send. Every other run sends that too
  --account <email>  Claude account that ran the --own files (only a label)
  -h, --help         Show this help`;

export interface IngestArgs { files: string[]; own: boolean; all: boolean; recent: boolean; days: number | null; account: string | null; outbox: boolean; help: boolean }

/** Strict: an unknown flag, a bad number or nothing to do is an error, not a silent no-op. */
export function parseIngestArgs(argv: string[]): IngestArgs {
	const { values, positionals: files } = parseArgs({ args: argv, allowPositionals: true, options: {
		all: { type: "boolean", default: false }, recent: { type: "boolean", default: false }, own: { type: "boolean", default: false },
		"since-days": { type: "string" }, account: { type: "string" }, outbox: { type: "boolean", default: false },
		help: { type: "boolean", short: "h", default: false } } });
	const days = values["since-days"] === undefined ? null : Number(values["since-days"]);
	if (days !== null && !(days > 0)) throw new Error("--since-days needs a number of days above 0");
	const wrong = files.find((f) => !f.endsWith(".jsonl") && !isVibeSession(f) && !isNanocoderFile(f) && !isOpenclawFile(f) && !isClineFile(f) && !isCrushFile(f) && !isAiderFile(f) && !isGooseFile(f) && !isHermesFile(f) && !isMastracodeFile(f) && !isDeepagentsFile(f) && !isNanobotFile(f) && !isOpenhandsDir(f));
	if (wrong !== undefined) throw new Error(`not a transcript (.jsonl): ${wrong}`);
	if (!values.help && files.length === 0 && !values.all && !values.recent && !values.outbox && days === null) throw new Error("nothing to ingest: give files, --since-days, --recent, --outbox or --all");
	return { files, own: values.own, all: values.all, recent: values.recent, days, account: values.account ?? null, outbox: values.outbox, help: values.help };
}

/** From which change on to look for sessions, or null to look at nothing but the given files. */
async function sinceOf({ all, recent, days }: IngestArgs): Promise<number | null> {
	let sinceMs: number | null = null;
	if (all) sinceMs = 0;
	else if (days !== null) sinceMs = Date.now() - days * 86_400_000;
	else if (recent && await claimRecentPass()) {
		recentPassStart = Date.now();
		sinceMs = await recentSinceMs();
	}
	return sinceMs;
}

async function* targetsOf({ files, own }: IngestArgs, sinceMs: number | null): AsyncGenerator<{ path: string; own: boolean }> {
	for (const path of files) yield { path, own };
	if (sinceMs === null) return;
	const off = disconnected(), dir = (sessions: string) => () => transcripts(sessions, sinceMs);
	const sources: Record<string, () => Iterable<string> | AsyncIterable<string>> = {
		aider: () => aiderFiles(sinceMs), crush: () => crushFiles(sinceMs), goose: () => gooseFiles(sinceMs), gptme: () => gptmeFiles(sinceMs), hermes: () => hermesFiles(sinceMs), mastracode: () => mastracodeFiles(sinceMs), deepagents: () => deepagentsFiles(sinceMs), nanobot: () => nanobotFiles(sinceMs), nanocoder: () => nanocoderFiles(sinceMs), xum: () => xumFiles(sinceMs), openclaw: () => openclawFiles(sinceMs),
		cline: () => clineFiles(sinceMs), openhands: () => openhandsSessions(sinceMs), vibe: () => vibeSessions(sinceMs), "grok-build": dir(grokSessions()),
		"claude-code": dir(PROJECTS), codex: dir(codexSessions()), interpreter: dir(interpreterSessions()), copilot: dir(copilotSessions()), codebuddy: dir(codebuddySessions()), droid: dir(droidSessions()),
		qwen: dir(qwenSessions()), kimi: dir(kimiSessions()), letta: dir(lettaSessions()), llxprt: dir(llxprtSessions()), pi: dir(piSessions()), omp: dir(ompSessions()),
	};
	for (const [client, paths] of Object.entries(sources)) {
		if (off.includes(client)) continue;
		for await (const path of paths()) if (!files.includes(path) && (client !== "grok-build" || isGrokFile(path)) && (client !== "llxprt" || isLlxprtFile(path))) yield { path, own: false }; // other files are there too
	}
}

if (import.meta.main) {
	let args: IngestArgs;
	try { args = parseIngestArgs(process.argv.slice(2)); } catch (error) {
		console.error(`${(error as Error).message}\nRun 'bun client/ingest.ts --help' for usage.`);
		process.exit(2);
	}
	if (args.help) { console.log(HELP); process.exit(0); }
	const { account } = args;
	const config = await loadConfig();
	let state = await loadState();
	let total = 0, count = 0, failed = 0;
	const started = Date.now();
	try { total += await sendOutbox(config); } catch (error) {
		failed++;
		console.error(`FAIL outbox: ${error instanceof Error ? error.message : error}`);
	}
	if (args.all || args.recent || args.days !== null) state = await afterRestore(config, state);
	if (args.all) for (const file of Object.values(state)) if (file.counted === false) delete file.counted;
	const sinceMs = await sinceOf(args);
	if (sinceMs !== null && !disconnected().includes("zed")) {
		// The end of a thread can have been left out last time, as not finished.
		try { total += await ingestZed(config, state, sinceMs - 2 * QUIET_MS); } catch (error) {
			failed++;
			console.error(`FAIL Zed's threads: ${error instanceof Error ? error.message : error}`);
		}
	}
	for await (const { path, own } of targetsOf(args, sinceMs)) {
		try {
			if (own && isPiFile(path) && (await piMeta(path))?.client !== "pi") await Bun.sleep(SAVES_MS); // also when the file is not there yet
			if (own && (isMastracodeFile(path) || isDeepagentsFile(path))) await Bun.sleep(SAVES_MS);
			total += isNanocoderFile(path) ? await ingestNanocoder(config, path, state, own) : isXumFile(path) ? await ingestXum(config, path, state, own) : isVibeSession(path) ? await ingestVibe(config, path, state, own) : isClineFile(path) ? await ingestCline(config, path, state, own) : isAiderFile(path) ? await ingestAider(config, path, state, own) : isCrushFile(path) ? await ingestCrush(config, path, state, own) : isGptmeFile(path) ? await ingestGptme(config, path, state, own) : isGooseFile(path) ? await ingestGoose(config, path, state, own) : isHermesFile(path) ? await ingestHermes(config, path, state, own) : isNanobotFile(path) ? await ingestNanobot(config, path, state, own) : isMastracodeFile(path) ? await ingestMastracode(config, path, state, own) : isDeepagentsFile(path) ? await ingestDeepagents(config, path, state, own) : isOpenhandsDir(path) ? await ingestOpenhands(config, path, state, own) : isOpenclawFile(path) ? await ingestOpenclaw(config, path, state, own) : await ingestFile(config, path, state, own, own ? account : null);
			count++;
			if (count % 200 === 0) { await saveState(state); console.log(`${count} files, ${total} events`); }
		} catch (error) {
			failed++;
			console.error(`FAIL ${path}: ${error instanceof Error ? error.message : error}`);
		}
	}
	await saveState(state);
	if (recentPassStart !== null && failed === 0) await Bun.write(RECENT_OK, String(recentPassStart));
	if (recentPassStart !== null && existsSync(join(STATE_DIR, "copies.json"))) {
		try { await (await import("../cli/copies")).copyIfDue(config); } catch (error) { console.error(`FAIL copy of the memory: ${error instanceof Error ? error.message : error}`); }
	}
	console.log(`ingested ${total} events from ${count} files in ${Math.round((Date.now() - started) / 1000)}s, ${failed} failed`);
	process.exit(failed === 0 ? 0 : 1);
}
