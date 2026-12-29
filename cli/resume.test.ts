import { expect, test } from "bun:test";
import { resumeCommand } from "./resume";

test("each tool has its own command, in the folder of the session", () => {
	const s = { session_id: "0b9c-1", cwd: "/home/me/app" };
	expect(resumeCommand({ ...s, client: null })).toBe("cd /home/me/app && claude --resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "codex" })).toBe("cd /home/me/app && codex resume 0b9c-1");
	expect(resumeCommand({ ...s, client: "copilot" })).toBe("cd /home/me/app && copilot --resume=0b9c-1");
	expect(resumeCommand({ ...s, client: "gemini" })).toBe("cd /home/me/app && gemini --resume 0b9c-1");
	expect(resumeCommand({ session_id: "ses_1", client: "opencode" })).toBe("opencode --session ses_1");
});
test("tools that cannot open a session by its id get none", () => {
	for (const client of ["cursor", "zed", "note", "constructor"]) expect(resumeCommand({ session_id: "a", client })).toBeNull();
});
test("a stored id or folder cannot add to the command", async () => {
	for (const session_id of ["a; ls", "--help", "$(ls)", "a\nls", ""]) expect(resumeCommand({ session_id })).toBeNull();
	for (const cwd of ["/a\nls", "/a\u001b[2K", "/a\u202eb", "-x"]) expect(resumeCommand({ session_id: "a", cwd })).toBeNull();
	const cwd = "/it's $(echo no) `x`; \"q\"";
	const line = resumeCommand({ session_id: "a", cwd })!;
	const proc = Bun.spawn(["sh", "-c", `cd() { printf %s "$1"; }; claude() { :; }; ${line}`], { stdout: "pipe" });
	expect(await new Response(proc.stdout).text()).toBe(cwd);
});
