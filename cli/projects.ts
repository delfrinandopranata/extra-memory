import { resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { projectFolder } from "../server/project";
import { UsageError } from "./usage";

interface Reply { folders: string[]; projects: { project: string; sessions: number; last_ts: string }[] }

export async function projects(config: ClientConfig, [action, path]: string[]) {
	const now = await api<Reply>(config, "/x/projects", { timeoutMs: 10_000 });
	if (action === undefined) {
		return { data: now, text: [
			...(now.folders.length > 0 ? ["Folders that hold projects", ...now.folders.map((f) => `  ~/${f}`), ""] : []),
			now.projects.length > 0 ? "Projects, newest first (UTC)" : "Nothing is stored yet.",
			...now.projects.map((p) => `  ${p.last_ts.slice(0, 16).replace("T", " ")}  ${p.project}: ${p.sessions} sessions`)].join("\n") };
	}
	if ((action !== "add" && action !== "remove") || path === undefined) throw new UsageError("usage: extra-memory projects [add|remove <folder>]");
	const folder = projectFolder(resolve(path));
	if (folder === null) throw new UsageError(`${resolve(path)} is not a folder inside your home folder`);
	if (action === "remove" && !now.folders.includes(folder)) throw new UsageError(`~/${folder} is not one of the folders that hold projects`);
	const folders = action === "add" ? [...now.folders.filter((f) => f !== folder), folder] : now.folders.filter((f) => f !== folder);
	await api(config, "/x/projects", { body: { folders }, timeoutMs: 10_000 });
	console.error("Sorting stored work. This can take some minutes for a large memory ...");
	const moved = { events: 0, sessions: 0 };
	for (let after: string | null | undefined; after !== null;) {
		const batch: typeof moved & { next: string | null } = await api(config, "/x/projects/sort", { body: { after }, timeoutMs: 120_000 });
		moved.events += batch.events;
		moved.sessions += batch.sessions;
		after = batch.next;
	}
	return { data: { folders, moved }, text: [
		action === "add" ? `Each folder in ~/${folder} is now a project of its own.` : `~/${folder} no longer holds projects.`,
		`Moved ${moved.sessions} stored sessions (${moved.events} events) to their project.`].join("\n") };
}
