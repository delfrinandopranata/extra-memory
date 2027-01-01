/** Checks that this machine stores and finds its sessions, and repairs what can be repaired from here. */
import { join } from "node:path";
import { api, MACHINE, type ClientConfig } from "../client/common";
import { backupPassword, checkBackups, readBackup } from "./backups";
import { checkCopies } from "./copies";
import { CLIENTS, install, missingHooks } from "./install";
import { warn } from "./print";
import { isUnfinished } from "./update";
import { UsageError } from "./usage";
import { checkWaiting } from "./waiting";

const TIMEOUT_MS = 10_000;
const INGEST = join(import.meta.dir, "..", "client", "ingest.ts");

/** Claude Desktop has no hooks, so it only searches. */
const ONLY_SEARCHES = ["claude-desktop"];
/** VS Code runs the hooks of Copilot, so its sessions carry that name. */
const STORED_AS: Record<string, string> = { vscode: "copilot" };
const minute = (time: string) => time.slice(0, 16).replace("T", " ");

/** `install` holds the tools to connect again, `ingest` the flags with which client/ingest.ts stores what is missing. */
interface Fixes { install: string[]; ingest: string[] }

async function examine(config: ClientConfig, backupsToo: boolean) {
	await api(config, "/health", { timeoutMs: TIMEOUT_MS });
	await api(config, "/x/context?project=doctor&limit=1", { timeoutMs: TIMEOUT_MS }); // needs the token and the database
	const hooks = await missingHooks();
	const { found, problems } = hooks;
	const fixes: Fixes = { install: hooks.fixes, ingest: [] };
	if (found.length === 0) problems.push("No supported AI tool was found on this machine.");
	let last: string | null = null;
	const newest: Record<string, string | null> = {};
	try {
		const stored = async (client?: string) => (await api<{ sessions: { last_ts: string }[] }>(config, `/x/sessions?${new URLSearchParams({ machine: MACHINE, limit: "1", ...(client ? { client } : {}) })}`,
			{ timeoutMs: TIMEOUT_MS })).sessions[0]?.last_ts ?? null;
		last = await stored();
		for (const name of found) if (!ONLY_SEARCHES.includes(name)) newest[name] = last && await stored(STORED_AS[name] ?? name);
		if (last === null) {
			problems.push(`No session from this machine (${MACHINE}) is stored yet. Store past ones with: bun client/ingest.ts --all`);
			fixes.ingest.push("--all");
		}
	} catch (error) {
		if (!/ 404: /.test(String(error))) throw error;
		problems.push("The memory API is older than this command. On the host, run: extra-memory update");
	}
	const lines = [`OK: memory API at ${config.url} answers and accepts this machine's token.`];
	if (last) lines.push(`OK: the newest session stored from this machine (${MACHINE}) is from ${minute(last)} UTC.`);
	if (found.length > 0) {
		lines.push("AI tools found here, each with its newest stored session:", ...found.map((name) =>
			`  ${CLIENTS[name].label}: ${ONLY_SEARCHES.includes(name) ? "only searches the memory" : newest[name] ? `${minute(newest[name])} UTC` : "none yet"}`));
	}
	if (await isUnfinished()) problems.push("The last update did not finish, so the memory may still run the old version. Finish it with: extra-memory update");
	const waiting = await checkWaiting();
	problems.push(...waiting.problems);
	fixes.ingest.push(...waiting.fixes);
	const backups = await checkBackups();
	if (backups?.ok) lines.push(`OK: ${backups.ok}`);
	// A memory without sessions has nothing to back up yet.
	if (backups?.problem && last) problems.push(backups.problem);
	const copy = await checkCopies();
	if (copy?.ok) lines.push(`OK: ${copy.ok}`);
	if (copy?.problem && last) problems.push(copy.problem);
	const files = backupsToo ? [...(backups?.newest ? [{ file: backups.newest.file, password: await backupPassword() }] : []), ...(copy?.file ? [{ file: copy.file, password: copy.passwordFile }] : [])] : [];
	if (backupsToo && files.length === 0) problems.push("There is no backup or copy on this machine to read. On a machine that uses the memory of another one, keep one with: extra-memory copies on");
	const read = [];
	for (const { file, password } of files) {
		warn(`Reading ${file} ...`);
		const result = await readBackup(file, password);
		read.push(result);
		if (result.ok) lines.push(`OK: ${result.ok}`);
		if (result.skipped) lines.push(`Not read: ${result.skipped}.`);
		if (result.problem) problems.push(result.problem);
	}
	return { fixes, data: { ok: true, url: config.url, clients: found, last_session: last, last_session_by_client: newest, waiting_turns: waiting.turns, last_backup: backups?.newest ? new Date(backups.newest.time).toISOString() : null, ...(backupsToo ? { backups_read: read.map(({ file, events, skipped, problem }) => ({ file, ok: skipped ? null : problem === undefined, events: events ?? null })) } : {}), problems },
		text: [...lines, ...problems.map((p) => `Problem: ${p}`)].join("\n") };
}

export async function doctor(config: ClientConfig, fix: boolean, dryRun: boolean, backupsToo = false): Promise<{ data: unknown; text: string }> {
	if (dryRun && !fix) throw new UsageError("--dry-run needs --fix");
	const { fixes, data, text } = await examine(config, backupsToo);
	if (!fix) return { data, text };
	const steps = [...(fixes.install.length > 0 ? [`extra-memory install ${fixes.install.join(" ")}`] : []), ...fixes.ingest.map((flag) => `bun client/ingest.ts ${flag}`)];
	if (steps.length === 0) return { data: { ...data, repairs: [] }, text: `${text}\n\nNothing to repair from here.` };
	if (dryRun) return { data: { ...data, dry_run: true, repairs: steps }, text: `${text}\n\nWould run:\n${steps.map((s) => `  ${s}`).join("\n")}` };

	const said: string[] = [];
	if (fixes.install.length > 0) said.push((await install(fixes.install, false)).text);
	for (const flag of fixes.ingest) {
		warn(`Storing sessions: client/ingest.ts ${flag} ...`);
		// What it says goes to stderr, apart from the result. Whether it worked shows in the second look.
		const proc = Bun.spawn([process.execPath, INGEST, flag], { stdin: "ignore", stdout: Bun.stderr, stderr: "inherit", env: process.env });
		if (await proc.exited !== 0) said.push(`Failed: bun client/ingest.ts ${flag}`);
	}
	const after = await examine(config, false);
	return { data: { ...after.data, repairs: steps }, text: [...said, "", `Ran:\n${steps.map((s) => `  ${s}`).join("\n")}`, "", after.text].join("\n").trim() };
}
