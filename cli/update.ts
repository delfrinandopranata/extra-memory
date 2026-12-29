/** Brings this copy of the repository to the newest version, and restarts the memory if this machine runs it. */
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withoutHungHelper } from "./docker";
import { DATABASE } from "./service";

const REPO = resolve(import.meta.dir, "..");
const BUN = process.execPath;

async function git(...args: string[]): Promise<string> {
	const proc = Bun.spawn(["git", "-C", REPO, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
	const [out, error, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	if (code !== 0) throw new Error(`git ${args[0]} failed: ${error.trim()}`);
	return out.trim();
}

export interface Step { what: string; command: string[]; slow?: string; docker?: boolean }

/** In git's own folder, from the merge until the last step is done. The version of the files alone says that all is new. */
const unfinishedFile = async () => resolve(REPO, await git("rev-parse", "--git-dir"), "extra-memory-unfinished");
export const isUnfinished = async (): Promise<boolean> => existsSync(join(REPO, ".git")) && existsSync(await unfinishedFile().catch(() => ""));

/** Seconds until a step that still runs is explained, and until it is stopped. */
const [HINT_S, STOP_S] = [120, 1200];

/** Runs a step with its output on the screen. Returns why it failed, or null. */
export async function runStep({ command, slow }: Step, cwd = REPO, hintMs = HINT_S * 1000, stopMs = STOP_S * 1000, env: Record<string, string> = {}): Promise<string | null> {
	// Its own output is progress, not the result of this command.
	const proc = Bun.spawn(command, { cwd, stdin: "ignore", stdout: Bun.stderr, stderr: "inherit", env: { ...process.env, ...env } });
	let stopped = false, kill: ReturnType<typeof setTimeout> | undefined;
	const hint = setTimeout(() => console.error(`Still running after ${Math.round(hintMs / 1000)} seconds. ${slow ?? "It can take longer on a slow connection."}`), hintMs);
	const stop = setTimeout(() => { stopped = true; proc.kill(); kill = setTimeout(() => proc.kill("SIGKILL"), 5000); }, stopMs);
	const code = await proc.exited;
	for (const timer of [hint, stop, kill]) clearTimeout(timer);
	if (stopped) return `this did not finish in ${Math.round(stopMs / 60_000)} minutes and was stopped`;
	return code === 0 ? null : "this failed";
}

const DOCKER_SLOW = `A first build downloads for some minutes. If nothing moves above, Docker may wait for its password helper (docker-credential-...).
Then stop this with Control+C, restart Docker, and run: extra-memory update`;

/** What has to run after the new version is there. A machine that only uses a memory needs nothing. */
export function stepsFor({ builtIn, docker }: { builtIn: boolean; docker: boolean }): Step[] {
	if (builtIn) {
		return [{ what: "Updating the database package", command: [BUN, "install", "--production", "--frozen-lockfile"] },
			// The new version's own setup: this process still runs the old one.
			{ what: "Restarting the memory", command: [BUN, join(REPO, "cli", "main.ts"), "setup"] }];
	}
	return docker ? [{ what: "Building and restarting the memory in Docker", command: ["docker", "compose", "--env-file", ".secrets.env", "up", "-d", "--build", "api"], slow: DOCKER_SLOW, docker: true }] : [];
}

const versionAt = async (ref: string) => (JSON.parse(await git("show", `${ref}:package.json`)) as { version: string }).version;

export async function update(dryRun: boolean, force: boolean): Promise<{ data: { ok: boolean; [key: string]: unknown }; text: string }> {
	if (!existsSync(join(REPO, ".git"))) throw new Error(`${REPO} is not a git clone, so it cannot update itself. Get the newest version the way you got this one`);
	if (await git("status", "--porcelain", "--untracked-files=no")) throw new Error(`${REPO} has changes of your own. Commit or undo them first, then run this again`);
	await git("fetch", "--quiet");
	const upstream = await git("rev-parse", "--abbrev-ref", "@{upstream}");
	const [from, to] = [await versionAt("HEAD"), await versionAt("@{upstream}")];
	const behind = Number(await git("rev-list", "--count", "HEAD..@{upstream}"));
	const marker = await unfinishedFile(), unfinished = existsSync(marker);
	const data = { ok: true, dry_run: dryRun, from, to, commits: behind };
	if (behind === 0 && !force && !unfinished) return { data, text: `extra-memory ${from} is the newest version. To repeat the steps after an update, add --force` };
	const steps = stepsFor({ builtIn: existsSync(DATABASE), docker: existsSync(join(REPO, ".secrets.env")) });
	if (dryRun) {
		return { data, text: [`would update extra-memory from ${from} to ${to} (${behind} commits from ${upstream})`,
			...steps.map((s) => `would run: ${s.command.join(" ")}`)].join("\n") };
	}
	if (unfinished) console.error("The last update did not finish, so its steps run again.");
	if (steps.length > 0) await writeFile(marker, "");
	if (behind > 0) await git("merge", "--quiet", "--ff-only", "@{upstream}");
	for (const step of steps) {
		console.error(`${step.what} ...`);
		const own = step.docker ? await withoutHungHelper() : null;
		if (own) console.error(`Docker's password helper (${own.helper}) does not answer. The build goes on without it, because it only gets public images.`);
		const problem = await runStep(step, undefined, undefined, undefined, own ? { DOCKER_CONFIG: own.dir } : {});
		await own?.remove();
		if (problem) throw new Error(`The new version is there, but ${problem}: ${step.command.join(" ")}\nUntil it works, the memory may still run the old version. After fixing the cause, run: extra-memory update`);
	}
	await rm(marker, { force: true });
	return { data, text: `${behind > 0 ? `Updated extra-memory from ${from} to ${to}` : `extra-memory ${to} is ready`}. What changed: ${join(REPO, "CHANGELOG.md")}\nTo let your AI tools use what is new, run: extra-memory install` };
}
