/** `extra-memory delete`: a session, a to-do list or a whole project. Says what it will delete, and asks, before it does. */
import { warn } from "./print";
import { api, projectAt, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

interface Target { id?: string; project?: string; list?: string; dryRun: boolean; force: boolean }
interface Session { session_id: string; project: string; first_ts: string; events: number; first_prompt: string | null }
interface ProjectCounts { project: string; sessions: number; events: number; list_entries: number; other_sessions: string[] }

/** A large project takes a while. */
const TIMEOUT_MS = 120_000;
const KEPT = "Its transcripts and existing backups still hold it.";

export async function remove(config: ClientConfig, target: Target): Promise<{ data: unknown; text: string }> {
	const { id, project, list, dryRun, force } = target;
	if (id !== undefined && (project !== undefined || list !== undefined)) throw new UsageError("give a session id, or --project and --list, not both");
	if (id === undefined && project === undefined && list === undefined) throw new UsageError("say what to delete: a session id, --list <name> or --project <name>");
	if (project !== undefined && (project.trim() === "" || project === "*")) throw new UsageError("--project must name one project");
	if (list !== undefined && list.trim() === "") throw new UsageError("--list must name a list");
	if (!dryRun && !force && !process.stdin.isTTY) throw new UsageError("delete asks before it deletes, and there is no terminal to ask in. Add --force to skip the question");

	const { path, look, done } = id !== undefined ? ofSession(id) : list !== undefined ? ofList(list, project) : ofProject(project!);
	const call = <T>(url: string, method: string) => api<T>(config, url, { method, timeoutMs: TIMEOUT_MS });
	let shown = path;
	if (dryRun || !force) {
		const { data, text, full } = await look(call);
		if (full) shown = full;
		if (dryRun) return { data, text: `Would delete:\n${text}` };
		warn(text);
		if (!confirm("Delete it for good? This cannot be undone.")) return { data: { deleted: null }, text: "Nothing was deleted." };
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
