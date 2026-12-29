import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutHungHelper } from "./docker";

test("only a password helper that hangs or is missing is left out, and the user's folder stays as it is", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-docker-")), bin = join(dir, "bin"), docker = join(dir, "docker");
	const path = process.env.PATH;
	const config = { auths: { x: {} }, credsStore: "test", credHelpers: { y: "test" }, currentContext: "desktop-linux" };
	const helper = async (script: string) => {
		await Bun.write(join(bin, "docker-credential-test"), `#!/bin/sh\n${script}\n`);
		await chmod(join(bin, "docker-credential-test"), 0o755);
	};
	try {
		process.env.PATH = `${bin}:${path}`;
		expect(await withoutHungHelper(docker, 500)).toBeNull();
		await mkdir(join(docker, "contexts"), { recursive: true });
		await Bun.write(join(docker, "contexts", "a"), "context");
		await Bun.write(join(docker, "config.json"), JSON.stringify(config));
		await helper("cat > /dev/null; echo 'credentials not found'; exit 1");
		expect(await withoutHungHelper(docker, 5000)).toBeNull();
		for (const broken of ["exec sleep 20", null]) {
			if (broken) await helper(broken); else await rm(join(bin, "docker-credential-test"));
			const made = (await withoutHungHelper(docker, 300))!;
			expect(made.helper).toBe("docker-credential-test");
			expect(JSON.parse(await readFile(join(made.dir, "config.json"), "utf8"))).toEqual({ currentContext: "desktop-linux" });
			expect(await readFile(join(made.dir, "contexts", "a"), "utf8")).toBe("context");
			await made.remove();
			expect(await Bun.file(join(made.dir, "config.json")).exists()).toBe(false);
		}
		expect(JSON.parse(await readFile(join(docker, "config.json"), "utf8"))).toEqual(config);
		expect(await readFile(join(docker, "contexts", "a"), "utf8")).toBe("context");
	} finally { process.env.PATH = path; await rm(dir, { recursive: true, force: true }); }
});
