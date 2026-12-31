/** `extra-memory machines`: the machines whose work is stored, and a new name for one of them. */
import { api, MACHINE, type ClientConfig } from "../client/common";
import { warn } from "./print";
import { UsageError } from "./usage";

interface Machine { machine: string; sessions: number; last_ts: string }
interface Renamed { machine: string; to: string; sessions: number; events: number; list_entries: number; merged: boolean }

/** Every event of the machine is written again, which takes a while in a large memory. */
const RENAME_TIMEOUT_MS = 600_000;
const counts = (d: Renamed) => `${d.sessions} sessions (${d.events} events) and ${d.list_entries} list entries`;

async function rename(config: ClientConfig, machine: string, to: string, { dryRun, force }: { dryRun: boolean; force: boolean }) {
	const call = (dry_run: boolean) => api<Renamed>(config, "/x/machines/rename", { body: { machine, to, dry_run }, timeoutMs: RENAME_TIMEOUT_MS });
	if (dryRun || !force) {
		const plan = await call(true);
		const text = `${plan.merged ? `Machine ${plan.to} has work already. It would also get` : `Machine ${plan.machine} would be named ${plan.to}, with`} ${counts(plan)}${plan.merged ? ` of ${plan.machine}` : ""}.`;
		if (dryRun) return { data: plan, text };
		if (plan.merged) {
			if (!process.stdin.isTTY) throw new UsageError(`machine ${plan.to} has work already, and there is no terminal to ask in. Add --force to make the two one machine`);
			warn(text);
			if (!confirm("Make the two one machine? This cannot be undone.")) return { data: plan, text: "Nothing was changed." };
		}
	}
	const done = await call(false);
	return { data: done, text: `${done.merged ? `Added the work of machine ${done.machine} to ${done.to}` : `Renamed machine ${done.machine} to ${done.to}`}: ${counts(done)}. New work gets the name that the machine has itself.` };
}

export async function machines(config: ClientConfig, [action, machine, to]: string[], options = { dryRun: false, force: false }) {
	if (action === undefined) {
		if (options.dryRun || options.force) throw new UsageError("--dry-run and --force only apply to machines rename");
		const data = await api<{ machines: Machine[] }>(config, "/x/machines", { timeoutMs: 10_000 });
		return { data, text: [data.machines.length > 0 ? "Machines, latest work first (UTC)" : "Nothing is stored yet.",
			...data.machines.map((m) => `  ${m.last_ts.slice(0, 16).replace("T", " ")}  ${m.machine}: ${m.sessions} sessions${m.machine === MACHINE ? "  (this machine)" : ""}`)].join("\n") };
	}
	if (action !== "rename" || !machine?.trim() || !to?.trim()) throw new UsageError("usage: extra-memory machines, or machines rename <name> <new name>");
	return rename(config, machine, to, options);
}
