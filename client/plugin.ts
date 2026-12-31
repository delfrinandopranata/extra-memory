/** Shared by the plugins that an AI tool loads into itself, so it uses nothing but Node. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface PluginOptions { bun?: string; hook?: string }
export const HOOK = fileURLToPath(new URL("./hook.ts", import.meta.url));
const TIMEOUT_MS = 5000;

/** What hook.ts prints, or "" when it fails or is slow. */
export const runHook = (bun: string, hook: string, client: string, mode: string, input: object) => new Promise<string>((resolve) => {
	const child = spawn(bun, [hook, mode, "--client", client], { stdio: ["pipe", "pipe", "ignore"], timeout: TIMEOUT_MS });
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (part: string) => { out += part; });
	child.stdin.on("error", () => {});
	child.on("error", () => resolve("")).on("close", (code) => resolve(code === 0 ? out.trim() : ""));
	child.stdin.end(JSON.stringify(input));
});
