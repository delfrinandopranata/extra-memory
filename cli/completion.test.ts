import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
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
