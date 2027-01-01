/** `extra-memory delete`: a session, a to-do list, a whole project or old sessions. Says what it will delete, and asks, before it does. */
import { warn } from "./print";
import { api, projectAt, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

interface Target { id?: string; tag?: string; project?: string; list?: string; before?: string; machine?: string; client?: string; dryRun: boolean; force: boolean }
interface Session { session_id: string; project: string; first_ts: string; events: number; first_prompt: string | null }
interface ProjectCounts { project: string; sessions: number; events: number; list_entries: number; other_sessions: string[] }

/** A large project takes a while. */
const TIMEOUT_MS = 120_000;
const KEPT = "Its transcripts and existing backups still hold it. While a backup does, it can come back: extra-memory undelete";

export async function remove(config: ClientConfig, target: Target): Promise<{ data: unknown; text: string }> {
	const { id, tag, project, list, before, machine, client, dryRun, force } = target;
	if (tag !== undefined && (id !== undefined || list !== undefined || before !== undefined || machine !== undefined || client !== undefined)) throw new UsageError("--tag only goes with --project");
	if (tag !== undefined && !tag.trim()) throw new UsageError("--tag must name a tag");
	if (before !== undefined && (id !== undefined || list !== undefined)) throw new UsageError("--before goes with --project, not with a session id or --list");
	if (before !== undefined && project === undefined) throw new UsageError("with --before, say of which project: --project <name>, or --project '*' for every one");
	if (before !== undefined && !before.trim()) throw new UsageError("--before must be a time, such as 365d or 2026-01-01");
	// Without --before these would be passed over, and everything of the project deleted.
	if (before === undefined && (machine !== undefined || client !== undefined)) throw new UsageError("--machine and --client only go with --before");
	if (id !== undefined && (project !== undefined || list !== undefined)) throw new UsageError("give a session id, or --project and --list, not both");
	if (id === undefined && tag === undefined && project === undefined && list === undefined) throw new UsageError("say what to delete: a session id, --list <name>, --tag <tag> or --project <name>");
	if (project !== undefined && (project.trim() === "" || (project === "*" && before === undefined && tag === undefined))) throw new UsageError("--project must name one project");
	if (list !== undefined && list.trim() === "") throw new UsageError("--list must name a list");
	if (!dryRun && !force && !process.stdin.isTTY) throw new UsageError("delete asks before it deletes, and there is no terminal to ask in. Add --force to skip the question");

	const { path, look, done } = tag !== undefined ? ofTag(tag.trim(), project === "*" ? undefined : project?.trim()) : before !== undefined ? ofOld({ before, project: project!.trim(), machine, client }) : id !== undefined ? ofSession(id) : list !== undefined ? ofList(list, project) : ofProject(project!);
	const call = <T>(url: string, method: string) => api<T>(config, url, { method, timeoutMs: TIMEOUT_MS });
	let shown = path;
	if (dryRun || !force) {
		const { data, text, full } = await look(call);
		if (full) shown = full;
		if (dryRun) return { data, text: `Would delete:\n${text}` };
		warn(text);
		if (!confirm(list === undefined ? "Delete it? Only a backup can bring it back." : "Delete it for good? This cannot be undone.")) return { data: { deleted: null }, text: "Nothing was deleted." };
	}
	const data = await call<any>(shown, "DELETE");
	return { data, text: done(data) };
}

type Call = <T>(url: string, method: string) => Promise<T>;
interface Kind { path: string; look: (call: Call) => Promise<{ data: unknown; text: string; /** The path with the whole id, when only its start was given. */ full?: string }>; done: (data: any) => string }

function ofSession(id: string): Kind {
	const path = `/x/session?${new URLSearchParams({ id })}`;
	return { path, done: (d: { deleted: string; events: number }) => `Deleted session ${d.deleted} (${d.events} events). ${KEPT}`,
		async look(call) {
			const { session: s } = await call<{ session: Session }>(`${path}&limit=1`, "GET");
			const prompt = (s.first_prompt ?? "").replace(/\s+/g, " ").trim();
			return { full: `/x/session?${new URLSearchParams({ id: s.session_id })}`, data: { session: s.session_id, project: s.project, events: s.events, dry_run: true },
				text: `Session ${s.session_id}, project ${s.project}, ${s.first_ts.slice(0, 16).replace("T", " ")} UTC, ${s.events} events\n  ${prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}` };
		} };
}

function ofList(list: string, project?: string): Kind {
	const path = `/x/work-state?${new URLSearchParams({ ...(project === undefined ? projectAt(process.cwd()) : { project }), list })}`;
	const name = (d: { project: string; list: string; entries: number }) => `list ${d.list} of project ${d.project} (${d.entries} entries)`;
	return { path, done: (d) => `Deleted ${name(d)}. Existing backups still hold it.`,
		async look(call) {
			const data = await call<{ project: string; list: string; entries: number }>(`${path}&dry_run=true`, "DELETE");
			return { data, text: `The ${name(data)}` };
		} };
}

function ofProject(project: string): Kind {
	const path = `/x/project?${new URLSearchParams({ project })}`;
	const counts = (d: ProjectCounts) => `project ${d.project}: ${d.sessions} sessions (${d.events} events) and ${d.list_entries} list entries`;
	const others = (d: ProjectCounts) => (d.other_sessions.length === 0 ? ""
		: `\nThese sessions began in another project and stay, also the part in ${d.project}. Delete them by id:\n${d.other_sessions.map((id) => `  ${id}`).join("\n")}`);
	return { path, done: (d) => `Deleted ${counts(d)}. Its transcripts and existing backups still hold it. New sessions in this project are stored again.${others(d)}`,
		async look(call) {
			const data = await call<ProjectCounts>(`${path}&dry_run=true`, "DELETE");
			return { data, text: `Everything of ${counts(data)}${others(data)}` };
		} };
}

interface TagCounts { tag: string; project: string | null; sessions: number; events: number; projects: string[] }

function ofTag(tag: string, project?: string): Kind {
	const path = `/x/tag?${new URLSearchParams({ tag, ...(project === undefined ? {} : { project }) })}`;
	const counts = (d: TagCounts) => `${d.sessions} ${d.sessions === 1 ? "session" : "sessions"} (${d.events} events) with the tag #${d.tag}, of ${d.projects.length === 1 ? "project" : "the projects"} ${d.projects.join(", ")}`;
	return { path, done: (d) => `Deleted ${counts(d)}. Their transcripts and existing backups still hold them. To-do lists have no tag, and stay.`,
		async look(call) {
			const data = await call<TagCounts>(`${path}&dry_run=true`, "DELETE");
			return { data, text: `${counts(data)}\nPinned sessions and notes with this tag go too. To-do lists have no tag, and stay.` };
		} };
}

interface OldCounts { project: string | null; before: string; sessions: number; events: number; pinned: number; notes?: number }

function ofOld(filter: Record<"before" | "project" | "machine" | "client", string | undefined>): Kind {
	const pathOf = (before: string) => `/x/sessions?${new URLSearchParams(Object.entries({ ...filter, before }).filter((e): e is [string, string] => e[1] !== undefined))}`;
	const only = [filter.machine && ` on ${filter.machine}`, filter.client && ` in ${filter.client}`].filter(Boolean).join("");
	const counts = (d: OldCounts) => `${d.sessions} sessions (${d.events} events) of ${d.project === null ? "every project" : `project ${d.project}`}${only} without work since ${d.before.slice(0, 16).replace("T", " ")} UTC`;
	const stay = (d: OldCounts) => `${d.pinned > 0 ? `\n${d.pinned} more are pinned, and stay.` : ""}${d.notes ? `\n${d.notes} more are your own notes, and stay. To delete those: --client note` : ""}`;
	return { path: pathOf(filter.before!), done: (d) => `Deleted ${counts(d)}. Their transcripts and existing backups still hold them.${stay(d)}`,
		async look(call) {
			const data = await call<OldCounts>(`${pathOf(filter.before!)}&dry_run=true`, "DELETE");
			// The time as it was shown: 365d ago is later by the time that the question is answered.
			return { data, full: pathOf(data.before), text: `${counts(data)}${stay(data)}` };
		} };
}
