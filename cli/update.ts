/** Brings this copy of the repository to the newest version, and restarts the memory if this machine runs it. */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DATABASE } from "./service";

const REPO = resolve(import.meta.dir, "..");
const BUN = process.execPath;

async function git(...args: string[]): Promise<string> {
	const proc = Bun.spawn(["git", "-C", REPO, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
	const [out, error, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	if (code !== 0) throw new Error(`git ${args[0]} failed: ${error.trim()}`);
	return out.trim();
}

export interface Step { what: string; command: string[] }

/** What has to run after the new version is there. A machine that only uses a memory needs nothing. */
export function stepsFor({ builtIn, docker }: { builtIn: boolean; docker: boolean }): Step[] {
	if (builtIn) {
		return [{ what: "Updating the database package", command: [BUN, "install", "--production", "--frozen-lockfile"] },
			// The new version's own setup: this process still runs the old one.
			{ what: "Restarting the memory", command: [BUN, join(REPO, "cli", "main.ts"), "setup"] }];
	}
	return docker ? [{ what: "Building and restarting the memory in Docker", command: ["docker", "compose", "--env-file", ".secrets.env", "up", "-d", "--build", "api"] }] : [];
}

const versionAt = async (ref: string) => (JSON.parse(await git("show", `${ref}:package.json`)) as { version: string }).version;

export async function update(dryRun: boolean, force: boolean): Promise<{ data: { ok: boolean; [key: string]: unknown }; text: string }> {
	if (!existsSync(join(REPO, ".git"))) throw new Error(`${REPO} is not a git clone, so it cannot update itself. Get the newest version the way you got this one`);
	if (await git("status", "--porcelain", "--untracked-files=no")) throw new Error(`${REPO} has changes of your own. Commit or undo them first, then run this again`);
	await git("fetch", "--quiet");
	const upstream = await git("rev-parse", "--abbrev-ref", "@{upstream}");
	const [from, to] = [await versionAt("HEAD"), await versionAt("@{upstream}")];
	const behind = Number(await git("rev-list", "--count", "HEAD..@{upstream}"));
	const data = { ok: true, dry_run: dryRun, from, to, commits: behind };
	if (behind === 0 && !force) return { data, text: `extra-memory ${from} is the newest version. To repeat the steps after an update, add --force` };
	const steps = stepsFor({ builtIn: existsSync(DATABASE), docker: existsSync(join(REPO, ".secrets.env")) });
	if (dryRun) {
		return { data, text: [`would update extra-memory from ${from} to ${to} (${behind} commits from ${upstream})`,
			...steps.map((s) => `would run: ${s.command.join(" ")}`)].join("\n") };
	}
	if (behind > 0) await git("merge", "--quiet", "--ff-only", "@{upstream}");
	for (const { what, command } of steps) {
		console.error(`${what} ...`);
		// Its own output is progress, not the result of this command.
		const code = await Bun.spawn(command, { cwd: REPO, stdin: "ignore", stdout: Bun.stderr, stderr: "inherit" }).exited;
		if (code !== 0) throw new Error(`The new version is there, but this failed: ${command.join(" ")}\nAfter fixing the cause, run: extra-memory update --force`);
	}
	return { data, text: `${behind > 0 ? `Updated extra-memory from ${from} to ${to}` : `extra-memory ${to} is ready`}. What changed: ${join(REPO, "CHANGELOG.md")}\nTo connect AI tools that are new here, run: extra-memory install` };
}
