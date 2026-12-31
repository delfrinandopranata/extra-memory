import { expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../test/databases";
import { launchdPlist, settingsIn, systemdUnit } from "./service";

test("service files keep odd paths whole", () => {
	const plist = launchdPlist(["/a b/<bun>", "serve"], "/l&g", { XM_BACKUP_DIR: "/back ups", XM_BACKUP_KEEP: "3" });
	expect(plist).toContain("<string>/a b/&lt;bun&gt;</string><string>serve</string>");
	expect(plist).toContain("<string>/l&amp;g</string>");
	expect(plist).toContain("<key>XM_BACKUP_DIR</key><string>/back ups</string><key>XM_BACKUP_KEEP</key><string>3</string>");
	expect(systemdUnit(['/a "b"/$c/100%', "serve"])).toContain('ExecStart="/a \\"b\\"/$$c/100%%" "serve"\n');
	expect(systemdUnit(["x"], { XM_BACKUP_DIR: "/back $ups" })).toContain('Environment="XM_BACKUP_DIR=/back $ups"\n');
});

test("running setup again finds the settings of the service", () => {
	const env = { XM_BACKUP_DIR: '/a "b" & <c>\\100% $d', XM_BACKUP_KEEP: "3" };
	expect(settingsIn(launchdPlist(["x"], "/log", env))).toEqual(env);
	expect(settingsIn(systemdUnit(["x"], env))).toEqual(env);
	expect(settingsIn(systemdUnit(["x"]))).toEqual({});
});

/** A machine with systemd, played by a script that runs the unit's command. */
test("setup starts a memory, repeats without harm, connects tools, and can be removed", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-setup-"));
	const port = await freePort();
	const systemctl = join(home, "bin/systemctl");
	await Bun.write(systemctl, `#!/bin/bash
[[ "$*" == *stop* || "$*" == *restart* || "$*" == *disable* ]] && [ -e "$HOME/pid" ] && { kill "$(cat "$HOME/pid")"; while kill -0 "$(cat "$HOME/pid")" 2>/dev/null; do sleep 0.05; done; rm "$HOME/pid"; }
if [[ "$*" == *restart* ]]; then
  [ -e "$HOME/broken" ] && { rm "$HOME/broken"; echo "no bus" >&2; exit 1; }
  command=$(sed -n 's/^ExecStart=//p' "$HOME/.config/systemd/user/extra-memory.service")
  eval "exec $command" > "$HOME/log" 2>&1 < /dev/null &
  echo $! > "$HOME/pid"
fi
exit 0
`);
	await Bun.$`chmod +x ${systemctl}`;
	await Bun.write(join(home, ".cursor/keep"), "");
	const more: Record<string, string> = {};
	const cli = async (...args: string[]) => {
		const env: Record<string, string> = { PATH: `${home}/bin:/usr/bin:/bin`, HOME: home, XM_PORT: String(port), ...more };
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), ...args], { env, stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	const config = join(home, ".extra-memory/client.json");
	try {
		expect((await cli("setup", "--dry-run")).out).toContain("would create");
		expect(await Bun.file(config).exists()).toBe(false);
		const first = await cli("setup");
		expect(first).toMatchObject({ code: 0, err: "Connecting Cursor ...\n" });
		expect(first.out).toContain(`The memory runs at http://127.0.0.1:${port}`);
		expect(first.out).toContain("Cursor\n  changed");
		expect((await stat(config)).mode & 0o777).toBe(0o600);
		const { token } = await Bun.file(config).json();
		expect((await cli("setup")).code).toBe(0);
		expect((await Bun.file(config).json()).token).toBe(token);
		expect((await cli("doctor")).code).toBe(0);
		expect(await cli("setup", "--new-token", "--remove")).toMatchObject({ code: 2 });
		expect((await cli("setup", "--new-token", "--dry-run")).out).toContain("would put a new token");
		expect((await Bun.file(config).json()).token).toBe(token);
		expect(await cli("setup", "--new-token")).toMatchObject({ code: 0, out: expect.stringContaining("The old one no longer works") });
		const changed = await Bun.file(config).json();
		expect(changed).toEqual({ url: `http://127.0.0.1:${port}`, token: expect.stringMatching(/^[0-9a-f]{64}$/) });
		expect(changed.token).not.toBe(token);
		expect((await stat(config)).mode & 0o777).toBe(0o600);
		const status = async (key: string) => (await fetch(`${changed.url}/x/projects`, { headers: { Authorization: `Bearer ${key}` } })).status;
		expect([await status(token), await status(changed.token)]).toEqual([401, 200]);
		await Bun.write(join(home, "broken"), "");
		expect(await cli("setup", "--new-token")).toMatchObject({ code: 1, err: expect.stringContaining("the old one is back. no bus") });
		expect(await Bun.file(config).json()).toEqual(changed);
		expect(await status(changed.token)).toBe(200);
		expect((await cli("doctor")).code).toBe(0);
		expect((await cli("export", join(home, "x.gz"))).out).toContain("Saved 0 events");
		expect(await cli("export", join(home, "x.gz"))).toMatchObject({ code: 1, err: expect.stringContaining("--force") });
		expect((await cli("import", join(home, "x.gz"))).code).toBe(0);
		await Bun.write(join(home, "password"), "correct horse battery\n");
		expect(await cli("export", join(home, "x.gz"), "--project", "none", "--force")).toMatchObject({ code: 1, err: expect.stringContaining("Nothing is stored for project none") });
		expect((await cli("export", join(home, "x.enc"), "--password-file", join(home, "password"))).out).toContain("It is encrypted");
		expect(await cli("import", join(home, "x.enc"))).toMatchObject({ code: 1, err: expect.stringContaining("--password-file") });
		expect((await cli("import", join(home, "x.enc"), "--password-file", join(home, "password"))).code).toBe(0);
		expect(await cli("import", config)).toMatchObject({ code: 1, err: expect.stringContaining(config) });
		more.XM_BACKUP_PASSWORD_FILE = "password";
		expect(await cli("setup")).toMatchObject({ code: 1, err: expect.stringContaining("full path") });
		more.XM_BACKUP_PASSWORD_FILE = join(home, "password");
		expect((await cli("setup")).out).toContain("An encrypted backup is made every day");
		delete more.XM_BACKUP_PASSWORD_FILE;
		expect((await cli("setup")).out).toContain("An encrypted backup is made every day");
		expect((await cli("setup", "--remove")).out).toContain("Its data stays");
		expect(await Bun.file(join(home, "pid")).exists()).toBe(false);
		expect(await cli("setup", "--new-token")).toMatchObject({ code: 2, err: expect.stringContaining("does not run in the background") });
		await rm(join(home, ".extra-memory/db"), { recursive: true });
		expect(await cli("setup")).toMatchObject({ code: 1, err: expect.stringContaining("does not answer") });
	} finally {
		const pid = await Bun.file(join(home, "pid")).text().catch(() => "");
		if (pid) process.kill(Number(pid));
		await rm(home, { recursive: true, force: true });
	}
}, 90_000);
