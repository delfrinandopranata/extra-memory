/** Lets `update` build without Docker's password helper when that hangs. The build needs only public images. */
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const HELPER_MS = 10_000;

interface DockerConfig { credsStore?: string; credHelpers?: Record<string, string>; [key: string]: unknown }

/** Whether the helper answers. Docker asks it the same before it gets a public image. Its answer can hold a password, so it is not read. */
async function answers(helper: string, waitMs: number): Promise<boolean> {
	try {
		const proc = Bun.spawn([helper, "get"], { stdin: new Blob(["https://index.docker.io/v1/"]), stdout: "ignore", stderr: "ignore", env: process.env });
		const timer = setTimeout(() => proc.kill("SIGKILL"), waitMs);
		await proc.exited;
		clearTimeout(timer);
		return proc.signalCode !== "SIGKILL";
	} catch { return false; } // not installed
}

/**
 * Null when Docker can work as it is. Else a temporary Docker config folder: a copy of the user's without the helper and
 * the sign-ins, so that the chosen context and the plugins stay. The user's own folder is not changed.
 */
export async function withoutHungHelper(dir = process.env.DOCKER_CONFIG || join(homedir(), ".docker"), waitMs = HELPER_MS): Promise<{ helper: string; dir: string; remove: () => Promise<void> } | null> {
	let config: DockerConfig;
	try { config = await Bun.file(join(dir, "config.json")).json(); } catch { return null; }
	if (typeof config?.credsStore !== "string" || !config.credsStore) return null;
	const helper = `docker-credential-${config.credsStore}`;
	if (await answers(helper, waitMs)) return null;
	const copy = await mkdtemp(join(tmpdir(), "extra-memory-docker-"));
	const { credsStore: _store, credHelpers: _helpers, auths: _auths, ...rest } = config;
	await writeFile(join(copy, "config.json"), JSON.stringify(rest), { mode: 0o600 });
	for (const name of await readdir(dir)) if (name !== "config.json" && existsSync(join(dir, name))) await symlink(join(dir, name), join(copy, name));
	return { helper, dir: copy, remove: () => rm(copy, { recursive: true, force: true }) };
}
