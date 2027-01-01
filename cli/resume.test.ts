import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MACHINE } from "../client/common";
import { handover } from "../client/handover";
import { resumeCommand } from "./resume";

test("each tool has its own command, in the folder of the session", () => {
	const s = { session_id: "0b9c-1", cwd: "/home/me/app" };
	expect(resumeCommand({ ...s, client: null })).toBe("cd /home/me/app && claude --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "codex" })).toBe("cd /home/me/app && codex resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "interpreter" })).toBe("cd /home/me/app && interpreter resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "copilot" })).toBe("cd /home/me/app && copilot --resume=0b9c-1");
	expect(resumeCommand({ ...s, client: "gemini" })).toBe("cd /home/me/app && gemini --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "llxprt" })).toBe("cd /home/me/app && llxprt --continue 0b9c-1");
	expect(resumeCommand({ ...s, client: "gptme" })).toBe("cd /home/me/app && gptme --name 0b9c-1");
	expect(resumeCommand({ ...s, session_id: "websocket-0b9c-1-0a1b2c3d", client: "nanobot" })).toBe("cd /home/me/app && nanobot agent -s websocket:0b9c-1");
	expect(resumeCommand({ ...s, client: "deepagents" })).toBe("cd /home/me/app && dcode -r 0b9c-1");
	expect(resumeCommand({ ...s, client: "mastracode" })).toBe("cd /home/me/app && mastracode resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "cline" })).toBe("cd /home/me/app && cline --id 0b9c-1");
	expect(resumeCommand({ ...s, client: "codebuddy" })).toBe("cd /home/me/app && codebuddy --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "droid" })).toBe("cd /home/me/app && droid --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "crush" })).toBe("cd /home/me/app && crush --session 0b9c-1");
	expect(resumeCommand({ ...s, session_id: "20270101_014146_eb235b", client: "hermes" })).toBe("cd /home/me/app && hermes --resume 20270101_014146_eb235b");
	expect(resumeCommand({ ...s, session_id: "20261231_1-0a1b2c3d", client: "goose" })).toBe("cd /home/me/app && goose session --resume --session-id 20261231_1");
	expect(resumeCommand({ ...s, session_id: "01a2-b", client: "grok-build" })).toBe("cd /home/me/app && grok --resume 01a2-b");
	expect(resumeCommand({ ...s, session_id: "local-conv-3-764b7c29", client: "letta" })).toBe("cd /home/me/app && letta --conv local-conv-3");
	expect(resumeCommand({ ...s, client: "omp" })).toBe("cd /home/me/app && omp --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "openhands" })).toBe("cd /home/me/app && openhands --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "nanocoder" })).toBe("cd /home/me/app && nanocoder --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "vibe" })).toBe("cd /home/me/app && vibe --resume 0b9c-1");
	expect(resumeCommand({ session_id: "ses_1", client: "opencode" })).toBe("opencode --session ses_1");
	expect(resumeCommand({ session_id: "ses_1", client: "kilo" })).toBe("kilo --session ses_1");
});
test("tools that cannot open a session by its id get none", () => {
	for (const client of ["cursor", "xum", "zed", "note", "constructor"]) expect(resumeCommand({ session_id: "a", client })).toBeNull();
});
test("a stored id or folder cannot add to the command", async () => {
	for (const session_id of ["a; ls", "--help", "$(ls)", "a\nls", ""]) expect(resumeCommand({ session_id })).toBeNull();
	for (const cwd of ["/a\nls", "/a\u001b[2K", "/a\u202eb", "-x"]) expect(resumeCommand({ session_id: "a", cwd })).toBeNull();
	const cwd = "/it's $(echo no) `x`; \"q\"";
	const line = resumeCommand({ session_id: "a", cwd })!;
	const proc = Bun.spawn(["sh", "-c", `cd() { printf %s "$1"; }; claude() { :; }; ${line}`], { stdout: "pipe" });
	expect(await new Response(proc.stdout).text()).toBe(cwd);
});

let dir: string, sessions: Record<string, unknown>[];
const queries: string[] = [];
const server = Bun.serve({ port: 0, fetch(req) {
	const { pathname, search, searchParams } = new URL(req.url);
	queries.push(pathname + search);
	const kind = searchParams.get("kind"), offset = Number(searchParams.get("offset"));
	if (kind) {
		const texts = kind === "prompt" ? ["dig the tunnel", "deeper", "it's \u001b[8mwet", "a", "pump it"] : ["Dug.", "Pumped."];
		return Response.json({ session: { ...sessions.find((s) => s.session_id === searchParams.get("id")), first_prompt: "Tunnel" }, total: texts.length, events: texts.slice(offset, offset + Number(searchParams.get("limit"))).map((text) => ({ text })) });
	}
	return Response.json(pathname === "/x/sessions" ? { sessions, query: searchParams.get("query") ?? undefined } : { session: sessions.find((s) => s.session_id === searchParams.get("id")) });
} });
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-resume-"));
	await Bun.write(join(dir, "codex"), "#!/bin/sh\necho \"codex got: $* in $(pwd -P)\"\nexit ${CODE:-0}\n");
	await chmod(join(dir, "codex"), 0o755);
	const on = (session_id: string, client: string, machine = MACHINE, cwd = dir) => ({ session_id, client, machine, cwd, project: "p", last_ts: "2026-12-01T10:00:00Z", first_prompt: `Work\non ${session_id}` });
	sessions = [on("z1", "zed"), on("c1", "codex"), on("far", "codex", "elsewhere"), on("gone", "codex", MACHINE, "/nonexistent/x"), on("g1", "gemini")];
});
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true }); });

const command = (args: string[]) => [process.execPath, join(import.meta.dir, "main.ts"), "resume", ...args];
const env = () => ({ ...process.env, PATH: `${dir}:/usr/bin:/bin`, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "x" });
async function plain(...args: string[]) {
	const proc = Bun.spawn(command(args), { env: env(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code };
}
/** The same in a terminal. */
async function inTerminal(args: string[], extra: Record<string, string> = {}, answers: string[] = []) {
	let out = "", asked = 0;
	const proc = Bun.spawn(command(args), { env: { ...env(), ...extra }, terminal: { data(terminal, data) {
		out += new TextDecoder().decode(data);
		if (out.split("picks none:").length - 1 > asked) terminal.write(`${answers[asked++] ?? ""}\n`);
	} } });
	return { code: await proc.exited, out: (await Bun.sleep(50), out) };
}

test("--dry-run prints the command of the newest session that can be opened, and starts nothing", async () => {
	expect(await plain("--dry-run", "-p", "p", "--client", "codex")).toMatchObject({ code: 0, out: `cd ${dir} && codex resume c1\n` });
	expect(queries.slice(-2)).toEqual([`/x/sessions?${new URLSearchParams({ project: "p", client: "codex", machine: MACHINE, limit: "100" })}`, "/x/session?id=c1&limit=1"]);
});
test("starts the tool in the folder of the session", async () => {
	const { code, out } = await inTerminal(["c1"]);
	expect(out).toMatch(/codex got: resume c1 in .*xm-resume-/);
	expect(code).toBe(0);
	expect(await inTerminal(["c1"], { CODE: "3" })).toMatchObject({ code: 1, out: expect.stringContaining("exit code 3") });
});
test("--pick asks for one of the sessions that can be opened here", async () => {
	queries.length = 0;
	const { code, out } = await inTerminal(["--pick", "dig", "tunnel", "-p", "p"], {}, ["7", "1"]);
	expect(queries[0]).toBe(`/x/sessions?${new URLSearchParams({ query: "dig tunnel", project: "p", machine: MACHINE, limit: "100" })}`);
	expect(out).toContain(" 1  2026-12-01 10:00  (codex)  p  Work on c1");
	expect(out).not.toContain("Work on z1"); // Zed opens no session by its id
	expect(out).toContain("no number 7 in the list");
	expect(out).toMatch(/codex got: resume c1 in /);
	expect(code).toBe(0);
});
test("--pick starts nothing without a number, and needs a terminal", async () => {
	const { code, out } = await inTerminal(["--pick"]);
	expect(out).toContain("Nothing was started.");
	expect(out).not.toContain("codex got");
	expect(code).toBe(0);
	expect(await plain("--pick", "--dry-run")).toMatchObject({ code: 2, err: expect.stringContaining("needs a terminal") });
	expect(await plain("two", "words", "--dry-run")).toMatchObject({ code: 2, err: expect.stringContaining("--pick") });
});
test("--pick with --in also lists sessions of other tools and machines", async () => {
	queries.length = 0;
	const { out } = await inTerminal(["--pick", "--in", "codex", "-p", "p", "--dry-run"], {}, ["1"]);
	expect(queries[0]).toBe(`/x/sessions?${new URLSearchParams({ project: "p", limit: "100" })}`);
	expect(out).toContain("elsewhere (codex)  p  Work on far");
	expect(out).toContain(`cd ${dir} && codex 'Go on with`);
});
test("says why a session is not opened", async () => {
	expect(await plain("c1")).toMatchObject({ code: 2, err: expect.stringContaining("needs a terminal") });
	expect(await plain("c1", "-p", "p", "--dry-run")).toMatchObject({ code: 2 });
	expect(await plain("z1", "--dry-run")).toMatchObject({ code: 1, err: expect.stringContaining("it ran in zed") });
	expect(await plain("far", "--dry-run")).toMatchObject({ code: 1, err: expect.stringContaining("ran on elsewhere. Go on with it there: cd ") });
	expect((await inTerminal(["gone"])).out).toContain("folder of this session is gone");
	expect((await inTerminal(["g1"])).out).toContain("gemini is not installed");
});

test("--in goes on with a session of any tool and machine in another tool, in this folder", async () => {
	const { out, code } = await plain("far", "--in", "gemini", "--dry-run", "--json"), { command, prompt } = JSON.parse(out);
	expect(code).toBe(0);
	expect(command).toStartWith(`cd ${process.cwd()} && gemini -i 'Go on with an earlier session: Tunnel\n`);
	expect(command).toContain("it'\\''s [8mwet"); // one argument, without the control character
	expect(prompt).toMatch(/ran in codex on elsewhere, project p, .* id far\./);
	expect(prompt).toEndWith("The first prompt was:\ndig the tunnel\n\nAn earlier prompt was:\ndeeper\n\nAn earlier prompt was:\nit's [8mwet\n\nAn earlier prompt was:\na\n\nThe last prompt was:\npump it\n\nThe last reply was:\nPumped.");
	queries.length = 0;
	expect((await plain("--in", "claude", "--client", "zed", "-p", "p", "--dry-run")).out).toStartWith(`cd ${dir} && claude 'Go on with`);
	expect(queries[0]).toBe(`/x/sessions?${new URLSearchParams({ project: "p", client: "zed", limit: "100" })}`); // of every machine
	expect((await inTerminal(["z1", "--in", "codex"])).out).toMatch(/Starting codex in [\s\S]*codex got: Go on with an earlier session: Tunnel[\s\S]*Pumped\. in .*xm-resume-/);
	expect(await plain("z1", "--in", "zed", "--dry-run")).toMatchObject({ code: 2, err: expect.stringContaining("Choose one of: claude-code, ") });
	expect(await plain("z1", "--in", "codex")).toMatchObject({ code: 2, err: expect.stringContaining("needs a terminal") });
	expect((await inTerminal(["z1", "--in", "pi"])).out).toContain("pi is not installed");
});
test("a session with one prompt and no reply tells it once", () => {
	const text = handover({ session_id: "s", machine: "mac", project: "p", client: null }, "dig\nhere", ["dig\nhere"], []);
	expect(text).toStartWith("Go on with an earlier session: dig\n");
	expect(text).toContain("ran in claude-code on mac");
	expect(text).toEndWith("wait for my answer.\n\nThe last prompt was:\ndig\nhere");
	expect(handover({ session_id: "s", machine: "m", project: "p" }, "x".repeat(9000), ["y".repeat(9000)], ["z".repeat(9000)]).length).toBeLessThan(11_500);
});
