import { warn } from "./print";
import { resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { projectFolder } from "../server/project";
import { UsageError } from "./usage";

interface Reply { folders: string[]; projects: { project: string; sessions: number; last_ts: string }[] }

interface Renamed { project: string; to: string; sessions: number; events: number; list_entries: number; merged: boolean }

const USAGE = "usage: extra-memory projects [add|remove <folder>], or projects rename <name> <new name>";

/** Renaming can be undone, except when the new name has work already: then it asks first. */
async function rename(config: ClientConfig, project: string, to: string, { dryRun, force }: { dryRun: boolean; force: boolean }) {
	const call = (dry_run: boolean) => api<Renamed>(config, "/x/projects/rename", { body: { project, to, dry_run }, timeoutMs: 120_000 });
	const counts = (d: Renamed) => `${d.sessions} sessions (${d.events} events) and ${d.list_entries} list entries`;
	if (dryRun || !force) {
		const plan = await call(true);
		const text = `${plan.merged ? `Project ${plan.to} exists already. It would also get` : `Project ${plan.project} would be named ${plan.to}, with`} ${counts(plan)}${plan.merged ? ` of ${plan.project}` : ""}.`;
		if (dryRun) return { data: plan, text };
		if (plan.merged) {
			if (!process.stdin.isTTY) throw new UsageError(`project ${plan.to} exists already, and there is no terminal to ask in. Add --force to make the two one project`);
			warn(text);
			if (!confirm("Make the two one project? This cannot be undone.")) return { data: plan, text: "Nothing was changed." };
		}
	}
	const done = await call(false);
	return { data: done, text: `${done.merged ? `Added project ${done.project} to ${done.to}` : `Renamed project ${done.project} to ${done.to}`}: ${counts(done)}. New work gets its project from its folder, as before.` };
}

export async function projects(config: ClientConfig, [action, path, to]: string[], options = { dryRun: false, force: false }) {
	if (action === "rename") {
		if (!path?.trim() || !to?.trim()) throw new UsageError(USAGE);
		return rename(config, path, to, options);
	}
	if (to !== undefined) throw new UsageError(USAGE);
	if (options.dryRun || options.force) throw new UsageError("--dry-run and --force only apply to projects rename");
	const now = await api<Reply>(config, "/x/projects", { timeoutMs: 10_000 });
	if (action === undefined) {
		return { data: now, text: [
			...(now.folders.length > 0 ? ["Folders that hold projects", ...now.folders.map((f) => `  ~/${f}`), ""] : []),
			now.projects.length > 0 ? "Projects, newest first (UTC)" : "Nothing is stored yet.",
			...now.projects.map((p) => `  ${p.last_ts.slice(0, 16).replace("T", " ")}  ${p.project}: ${p.sessions} sessions`)].join("\n") };
	}
	if ((action !== "add" && action !== "remove") || path === undefined) throw new UsageError(USAGE);
	const folder = projectFolder(resolve(path));
	if (folder === null) throw new UsageError(`${resolve(path)} is not a folder inside your home folder`);
	if (action === "remove" && !now.folders.includes(folder)) throw new UsageError(`~/${folder} is not one of the folders that hold projects`);
	const folders = action === "add" ? [...now.folders.filter((f) => f !== folder), folder] : now.folders.filter((f) => f !== folder);
	await api(config, "/x/projects", { body: { folders }, timeoutMs: 10_000 });
	warn("Sorting stored work. This can take some minutes for a large memory ...");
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
