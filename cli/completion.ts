/** `extra-memory completion`: a script that lets a shell complete commands, flags and names with Tab. For names it asks `extra-memory completion <kind>`. */
import { api, loadConfig } from "../client/common";
import { UsageError } from "./usage";

export interface Completable { name: string; summary: string; flags: { name: string; short?: string; help: string; value?: boolean }[]; words: string[] }

/** Single-quoted for a shell. Fish also reads a backslash in it. */
const quoted = (s: string, fish = false) => `'${(fish ? s.replace(/\\/g, "\\\\") : s).replace(/'/g, fish ? "\\'" : "'\\''")}'`;
/** Fits on one line of the list that the shell shows. */
const firstPart = (s: string) => s.split(/[.;(]/)[0].trim();

/** The flags whose values are names that the memory knows. */
const NAMED: Record<string, string[]> = { project: ["--project", "-p"], tag: ["--tag"], machine: ["--machine"], client: ["--client"] };
const TIMEOUT_MS = 3000;

/** The names of one kind, each on its own line. Nothing when the memory does not answer: a shell that completes is no place for an error. */
export async function names(kind: string, clients: string[]): Promise<string[]> {
	const of = async (path: string, list: string, key: string) => ((await api<Record<string, Record<string, string>[]>>(await loadConfig(), path, { timeoutMs: TIMEOUT_MS }))[list] ?? []).map((row) => row[key]!);
	try {
		const found = kind === "project" ? await of("/x/projects", "projects", "project") : kind === "tag" ? await of("/x/tags", "tags", "tag") : kind === "machine" ? await of("/x/machines", "machines", "machine") : [...clients, "note"];
		return found.filter((name) => !/\p{C}/u.test(name)); // a control character could do harm in a terminal
	} catch { return []; }
}
export const isKind = (kind: string) => Object.hasOwn(NAMED, kind);

function bash(commands: Completable[]): string {
	return `_extra_memory() {
	local cur="\${COMP_WORDS[COMP_CWORD]}" words=""
	COMPREPLY=()
	case "\${COMP_WORDS[COMP_CWORD-1]}" in
${Object.entries(NAMED).map(([kind, flags]) => `		${flags.join("|")}) words=${kind} ;;`).join("\n")}
	esac
	if [ -n "$words" ] && [ "$COMP_CWORD" -gt 2 ]; then
		local name
		while IFS= read -r name; do
			case "$name" in "$cur"*) COMPREPLY+=("$(printf %q "$name")") ;; esac
		done < <(extra-memory completion "$words" 2>/dev/null)
		return
	fi
	words=""
	if [ "$COMP_CWORD" -eq 1 ]; then
		words=${quoted([...commands.map((c) => c.name), "help", "--help", "--version"].join(" "))}
	else
		case "\${COMP_WORDS[1]}" in
			help) words=${quoted(commands.map((c) => c.name).join(" "))} ;;
${commands.map((c) => `			${c.name})
				case "$cur" in
					-*) words=${quoted(c.flags.map((f) => `--${f.name}`).join(" "))} ;;
					*) [ "$COMP_CWORD" -eq 2 ] && words=${quoted(c.words.join(" "))} ;;
				esac ;;`).join("\n")}
		esac
	fi
	COMPREPLY=($(compgen -W "$words" -- "$cur"))
}
complete -o default -F _extra_memory extra-memory`;
}

function zsh(commands: Completable[]): string {
	const pair = (name: string, help: string) => quoted(`${name}:${firstPart(help)}`);
	return `#compdef extra-memory
_extra_memory() {
	local -a items
	if (( CURRENT == 2 )); then
		items=(${[...commands.map((c) => pair(c.name, c.summary)), pair("help", "Show help")].join(" ")})
		_describe command items
		return
	fi
	local kind=""
	case "$words[CURRENT-1]" in
${Object.entries(NAMED).map(([kind, flags]) => `		${flags.join("|")}) kind=${kind} ;;`).join("\n")}
	esac
	if [[ -n "$kind" ]] && (( CURRENT > 3 )); then
		compadd -- \${(f)"$(extra-memory completion $kind 2>/dev/null)"}
		return
	fi
	case "$words[2]" in
		help) items=(${commands.map((c) => pair(c.name, c.summary)).join(" ")}) ;;
${commands.map((c) => `		${c.name})
			if [[ "$PREFIX" == -* ]]; then items=(${c.flags.map((f) => pair(`--${f.name}`, f.help)).join(" ")})
			elif (( CURRENT == 3 )); then items=(${c.words.map((w) => quoted(w)).join(" ")}); fi ;;`).join("\n")}
	esac
	if (( $#items )); then _describe value items; else _files; fi
}
if [ "$funcstack[1]" = "_extra_memory" ]; then _extra_memory "$@"; else compdef _extra_memory extra-memory; fi`;
}

function fish(commands: Completable[]): string {
	const line = (rest: string) => `complete -c extra-memory ${rest}`;
	return [...[...commands.map((c) => [c.name, c.summary]), ["help", "Show help"]].map(([name, summary]) => line(`-n __fish_use_subcommand -f -a ${name} -d ${quoted(firstPart(summary), true)}`)),
		line(`-n '__fish_seen_subcommand_from help' -f -a ${quoted(commands.map((c) => c.name).join(" "), true)}`),
		...commands.flatMap((c) => [
			...(c.words.length > 0 ? [line(`-n '__fish_seen_subcommand_from ${c.name}' -f -a ${quoted(c.words.join(" "), true)}`)] : []),
			...c.flags.map((f) => line(`-n '__fish_seen_subcommand_from ${c.name}' -l ${f.name}${f.short ? ` -s ${f.short}` : ""}${Object.hasOwn(NAMED, f.name) ? ` -x -a '(extra-memory completion ${f.name} 2>/dev/null)'` : f.value ? " -r" : ""} -d ${quoted(firstPart(f.help), true)}`))])].join("\n");
}

const SHELLS: Record<string, (commands: Completable[]) => string> = { bash, zsh, fish };

export function completion(shell: string, commands: Completable[]): string {
	if (!Object.hasOwn(SHELLS, shell)) throw new UsageError(`completion knows ${[...Object.keys(SHELLS), ...Object.keys(NAMED)].join(", ")}, not "${shell}"`);
	return SHELLS[shell](commands);
}
