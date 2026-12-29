import { afterAll, beforeAll, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runStep, stepsFor } from "./update";

const REPO = resolve(import.meta.dir, "..");
let dir: string, origin: string, clone: string;

const git = (cwd: string, ...args: string[]) => {
	const { exitCode, stderr } = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-C", cwd, ...args]);
	if (exitCode !== 0) throw new Error(stderr.toString());
};
const run = async (...args: string[]) => {
	const proc = Bun.spawn([process.execPath, join(clone, "cli", "main.ts"), "update", ...args], { stdout: "pipe", stderr: "pipe",
		env: { ...process.env, HOME: join(dir, "home"), PATH: `${dir}/bin:${process.env.PATH}` } });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
};
const release = async (version: string) => {
	await Bun.write(join(origin, "package.json"), JSON.stringify({ version }));
	git(origin, "commit", "-qam", version);
};

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-update-"));
	[origin, clone] = [join(dir, "origin"), join(dir, "clone")];
	for (const part of ["cli", "client", "server"]) await cp(join(REPO, part), join(origin, part), { recursive: true });
	await Bun.write(join(origin, "package.json"), JSON.stringify({ version: "1.0.0" }));
	await Bun.write(join(origin, ".gitignore"), ".secrets.env\n");
	await mkdir(join(dir, "home"));
	await Bun.write(join(dir, "bin", "docker"), `#!/bin/sh\necho "docker $@" >> "${dir}/calls"\n[ ! -e "${dir}/fail" ]\n`);
	Bun.spawnSync(["chmod", "+x", join(dir, "bin", "docker")]);
	git(dir, "init", "-q", "origin");
	git(origin, "add", "-A");
	git(origin, "commit", "-qm", "1.0.0");
	git(dir, "clone", "-q", origin, clone);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

test("nothing new, a dry run, then the update", async () => {
	expect((await run()).out).toContain("1.0.0 is the newest version");
	await release("1.1.0");
	expect((await run("--dry-run")).out).toStartWith("would update extra-memory from 1.0.0 to 1.1.0 (1 commits");
	expect(await run()).toMatchObject({ code: 0, err: "", out: expect.stringContaining("Updated extra-memory from 1.0.0 to 1.1.0") });
	expect((await Bun.file(join(clone, "package.json")).json()).version).toBe("1.1.0");
	expect(await Bun.file(join(dir, "calls")).exists()).toBe(false);
});
test("with Docker the memory is built again, and the next update repeats that after a failure", async () => {
	await Bun.write(join(clone, ".secrets.env"), "");
	await Bun.write(join(dir, "fail"), "");
	await release("1.2.0");
	expect(await run()).toMatchObject({ code: 1, err: expect.stringContaining("may still run the old version") });
	expect((await run()).err).toContain("The last update did not finish");
	await rm(join(dir, "fail"));
	expect(await run()).toMatchObject({ code: 0, out: expect.stringContaining("extra-memory 1.2.0 is ready") });
	expect(await Bun.file(join(dir, "calls")).text()).toBe("docker compose --env-file .secrets.env up -d --build api\n".repeat(3));
	expect((await run()).out).toContain("1.2.0 is the newest version");
	expect(await run("--force")).toMatchObject({ code: 0, out: expect.stringContaining("extra-memory 1.2.0 is ready") });
});
test("the Docker build goes on without a password helper that is not there", async () => {
	await Bun.write(join(dir, "home", ".docker", "config.json"), '{"credsStore":"missing-in-this-test"}');
	await Bun.write(join(dir, "bin", "docker"), `#!/bin/sh\ncat "$DOCKER_CONFIG/config.json" > "${dir}/seen"\n`);
	expect(await run("--force")).toMatchObject({ code: 0, err: expect.stringContaining("password helper (docker-credential-missing-in-this-test) does not answer") });
	expect(await Bun.file(join(dir, "seen")).text()).toBe("{}");
});
test("a step that hangs is explained, and stopped in the end", async () => {
	const step = (script: string) => runStep({ what: "", command: ["sh", "-c", script] }, dir, 50, 300);
	const started = performance.now();
	expect(await step("exec sleep 20")).toContain("was stopped");
	expect(performance.now() - started).toBeLessThan(5000);
	expect(await step("exit 3")).toBe("this failed");
	expect(await step("exit 0")).toBeNull();
});
test("changes of your own are never overwritten", async () => {
	await release("1.3.0");
	await Bun.write(join(clone, "package.json"), '{"version":"mine"}');
	expect(await run()).toMatchObject({ code: 1, err: expect.stringContaining("changes of your own") });
	expect(await Bun.file(join(clone, "package.json")).text()).toBe('{"version":"mine"}');
});
test("the built-in memory gets its packages and a restart by the new version", () => {
	expect(stepsFor({ builtIn: true, docker: false }).map((s) => s.command.slice(1).join(" "))).toEqual(
		["install --production --frozen-lockfile", `${join(REPO, "cli", "main.ts")} setup`]);
	expect(stepsFor({ builtIn: false, docker: false })).toEqual([]);
});
