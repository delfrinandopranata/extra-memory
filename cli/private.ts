/** `extra-memory private`: folders whose work is never stored. */
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { privateFolder } from "../server/project";
import { UsageError } from "./usage";

interface Reply { folders: string[]; stored_sessions: string[] }
const SHOWN = 20;
const name = (folder: string) => (folder.startsWith("/") ? folder : `~/${folder}`);

/** The folder as it was typed and, behind a symbolic link, as it really is: an AI tool can report either. */
export function namesOf(path: string): string[] {
	const full = resolve(path);
	const names = [full, ...(existsSync(full) ? [realpathSync(full)] : [])].map(privateFolder);
	if (names.includes(null)) throw new UsageError(`${full} cannot be private`);
	return [...new Set(names as string[])];
}

const storedBefore = (ids: string[]): string[] => (ids.length === 0 ? [] : ["",
	`${ids.length} sessions from private folders are stored already, and stay. Delete one with: extra-memory delete <id>`,
	...ids.slice(0, SHOWN).map((id) => `  ${id}`), ...(ids.length > SHOWN ? [`  and ${ids.length - SHOWN} more: extra-memory private --json`] : [])]);

export async function privacy(config: ClientConfig, [action, path]: string[]) {
	if (action !== undefined && ((action !== "add" && action !== "remove") || path === undefined)) throw new UsageError("usage: extra-memory private [add|remove <folder>]");
	const names = path === undefined ? [] : namesOf(path);
	// A typing mistake must not pass for a private folder.
	if (action === "add" && !existsSync(resolve(path))) throw new UsageError(`There is no folder ${resolve(path)} on this machine`);
	const now = await api<Reply>(config, "/x/private", { timeoutMs: 30_000 });
	if (action === undefined) {
		return { data: now, text: [...(now.folders.length === 0 ? ["No folder is private: work in every folder is stored."] : ["Private folders, whose work is never stored", ...now.folders.map((f) => `  ${name(f)}`)]),
			...storedBefore(now.stored_sessions)].join("\n") };
	}
	if (action === "remove" && !names.some((f) => now.folders.includes(f))) throw new UsageError(`${name(names[0])} is not one of the private folders`);
	const rest = now.folders.filter((f) => !names.includes(f));
	const data = await api<Reply>(config, "/x/private", { body: { folders: action === "add" ? [...rest, ...names] : rest }, timeoutMs: 30_000 });
	return { data, text: action === "add" ? [`Work in ${names.map(name).join(" and ")} is not stored from now on, on every machine.`, ...storedBefore(data.stored_sessions)].join("\n")
		: `New work in ${name(names[0])} is stored again.` };
}
