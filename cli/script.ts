/** `extra-memory commands --script`: the shell commands of one session in their order, as a shell script to read and keep. It runs nothing. */
import type { ClientConfig } from "../client/common";
import { SHELL_TOOLS, shellCommand } from "../server/command";
import { type Entry, transcript } from "./transcript";

interface Step { ts: string; command: string; cut: boolean }

const oneLine = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();

export async function sessionScript(config: ClientConfig, id: string, words: string[]) {
	const wanted = words.map((w) => w.toLowerCase());
	const { session, events } = (await transcript(config, id, "tool")).data as { session: Record<string, any>; events: Entry[] };
	const steps: Step[] = events.filter((e) => SHELL_TOOLS.includes(String(e.tool).toLowerCase())).flatMap((e) => {
		const command = shellCommand(e.text);
		return command !== null && wanted.every((w) => command.toLowerCase().includes(w)) ? [{ ts: e.ts, command, cut: /…$/.test(e.text) }] : [];
	});
	const title = oneLine(session.first_prompt), cut = steps.filter((s) => s.cut).length;
	const head = ["#!/usr/bin/env bash", `# ${title.length > 120 ? `${title.slice(0, 120)}…` : title || "Session"}`, `# Session ${session.session_id}, project ${oneLine(session.project)}, ${oneLine(session.machine)}, times UTC.`,
		"# The commands that an AI ran, from first to last. Some may have failed. Read them before you run them.",
		...(cut > 0 ? [`# The memory has only the start of ${cut} of them: ${cut === 1 ? "it is a comment" : "they are comments"} here.`] : [])];
	return { data: { session_id: session.session_id as string, project: session.project as string, commands: steps },
		text: [...head, ...(steps.length === 0 ? ["", `# No command${words.length > 0 ? ` with "${oneLine(words.join(" "))}"` : ""} was run in this session.`] : []),
			...steps.flatMap((s) => ["", `# ${s.ts.slice(0, 16).replace("T", " ")}${s.cut ? ", only the start" : ""}`, s.cut ? s.command.replace(/^/gm, "# ") : s.command])].join("\n") };
}
