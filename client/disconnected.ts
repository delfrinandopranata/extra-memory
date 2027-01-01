/** The AI tools that `extra-memory uninstall` disconnected on this machine. Their sessions are no longer stored. */
import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { STATE_DIR } from "./common";

export const DISCONNECTED = join(STATE_DIR, "disconnected.json");

export function disconnected(file = DISCONNECTED): string[] {
	let text: string;
	try { text = readFileSync(file, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
	let names: unknown;
	try { names = JSON.parse(text); } catch { /* said below */ }
	// Going on would store what the person asked not to store.
	if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) throw new Error(`${file} is damaged. It should hold a list such as ["codex"]: the tools that are not stored. Correct it, or delete it to store every tool`);
	return names;
}

export async function setDisconnected(names: string[], file = DISCONNECTED): Promise<void> {
	if (names.length === 0) return rm(file, { force: true });
	await mkdir(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, `${JSON.stringify([...new Set(names)].sort())}\n`, { mode: 0o600 });
	await rename(tmp, file);
}
