import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const MAIN = resolve(import.meta.dir, "main.ts");
const run = async (...command: string[]) => {
	const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
};
const script = async (shell: string) => (await run(process.execPath, MAIN, "completion", shell)).out;

test("bash completes commands, the first word after one, and only the flags of that command", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-completion-"));
	try {
		await Bun.write(join(dir, "c"), await script("bash"));
		const complete = async (...words: string[]) => {
			const { out, err } = await run("bash", "-c", `source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _extra_memory; echo "\${COMPREPLY[*]}"`, "x", join(dir, "c"), "extra-memory", ...words);
			expect(err).toBe("");
			return out.trim();
		};
		expect(await complete("se")).toBe("search session sessions setup serve".split(" ").filter((w) => w.startsWith("se")).join(" "));
		expect(await complete("lists", "d")).toBe("done drop");
		expect(await complete("lists", "done", "d")).toBe("");
		expect(await complete("recap", "--s")).toBe("--since");
		expect(await complete("context", "--s")).toBe("");
		expect(await complete("help", "rec")).toBe("recover recap recall");
	} finally { await rm(dir, { recursive: true, force: true }); }
});

test.each(["zsh", "fish"])("the %s script has valid syntax, where that shell is installed", async (shell) => {
	const text = await script(shell);
	expect(text).toContain("recap");
	expect(text).toContain(shell === "fish" ? "-l since" : "--since:");
	if (!Bun.which(shell)) return;
	const dir = await mkdtemp(join(tmpdir(), "xm-completion-"));
	try {
		await Bun.write(join(dir, "c"), text);
		expect(await run(shell, "-n", join(dir, "c"))).toEqual({ out: "", err: "", code: 0 });
	} finally { await rm(dir, { recursive: true, force: true }); }
});

test("another shell is a usage error", async () => { expect(await run(process.execPath, MAIN, "completion", "csh")).toMatchObject({ code: 2, out: "" }); });

test("names come from the memory, and a shell never runs what stands in one", async () => {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => Response.json(new URL(req.url).pathname === "/x/projects" ? { projects: ["shop", "shop two", "$(touch hacked)", "blog", "bad\u001b[2J"].map((project) => ({ project })) }
		: new URL(req.url).pathname === "/x/tags" ? { tags: [{ tag: "acme" }] } : { machines: [{ machine: "mac" }] }) });
	const dir = await mkdtemp(join(tmpdir(), "xm-completion-"));
	const env = { HOME: dir, PATH: `${dir}:${process.env.PATH}`, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t", TERM: "dumb" };
	const shell = async (...command: string[]) => (await new Response(Bun.spawn(command, { cwd: dir, env, stdout: "pipe", stderr: "pipe" }).stdout).text()).trim();
	try {
		await Bun.write(join(dir, "extra-memory"), `#!/bin/sh\nexec "${process.execPath}" "${MAIN}" "$@"\n`);
		await chmod(join(dir, "extra-memory"), 0o755);
		expect(await shell("extra-memory", "completion", "project")).toBe("shop\nshop two\n$(touch hacked)\nblog");
		expect(await shell("extra-memory", "completion", "machine")).toBe("mac");
		expect(await shell("extra-memory", "completion", "client")).toContain("codex\n");
		for (const name of ["bash", "zsh", "fish"]) await Bun.write(join(dir, name), await script(name));
		const bash = (...words: string[]) => shell("bash", "-c", `source ./bash; COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _extra_memory; printf '%s\\n' "\${COMPREPLY[@]}"`, "x", "extra-memory", ...words);
		expect(await bash("sessions", "--project", "sh")).toBe("shop\nshop\\ two");
		expect(await bash("sessions", "-p", "$")).toBe("\\$\\(touch\\ hacked\\)");
		expect(await bash("sessions", "--tag", "")).toBe("acme");
		expect(await bash("sessions", "--tag", "acme", "--unta")).toBe("--untagged");
		if (Bun.which("fish")) {
			const fish = async (line: string) => (await shell("fish", "--no-config", "-c", `source ./fish; complete -C '${line}'`)).replace(/\t.*/g, "");
			expect(await fish("extra-memory sessions --project sh")).toBe("shop\nshop two");
			expect(await fish("extra-memory sessions --tag ")).toBe("acme");
		}
		if (Bun.which("zsh")) expect(await shell("zsh", "-f", "-c", `compadd() { shift; print -l -- "$@"; }; compdef() { :; }; source ./zsh; words=(extra-memory sessions -p sh); CURRENT=4; _extra_memory`)).toBe("shop\nshop two\n$(touch hacked)\nblog");
		expect(await Bun.file(join(dir, "hacked")).exists()).toBe(false);
	} finally { await server.stop(true); await rm(dir, { recursive: true, force: true }); }
}, 60_000);
