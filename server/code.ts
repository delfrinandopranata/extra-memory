/** The blocks of code that a text in Markdown holds. */

export interface Block { language: string | null; code: string }

const SAME: Record<string, string> = { ts: "typescript", js: "javascript", py: "python", sh: "bash", shell: "bash", zsh: "bash", console: "bash", yml: "yaml", rb: "ruby", rs: "rust", golang: "go", "c++": "cpp", "c#": "csharp", cs: "csharp", ps1: "powershell", kt: "kotlin", md: "markdown", docker: "dockerfile" };
/** One name for a language, which an AI writes in several ways. */
export const languageOf = (name: string) => SAME[name.toLowerCase()] ?? name.toLowerCase();

/** A block without an end goes on to the end of the text: a stored text can be cut off. */
export function codeBlocks(text: string): Block[] {
	const blocks: Block[] = [];
	let open: { fence: string; indent: number; language: string | null; lines: string[] } | null = null;
	const close = () => {
		const code = open!.lines.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
		if (code.trim()) blocks.push({ language: open!.language, code });
		open = null;
	};
	for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
		if (open) {
			const end = line.match(/^\s*(`{3,}|~{3,})\s*$/)?.[1];
			if (end && end[0] === open.fence[0] && end.length >= open.fence.length) close();
			// A block in a list is indented as a whole.
			else open.lines.push(line.slice(Math.min(open.indent, line.length - line.trimStart().length)));
			continue;
		}
		const start = line.match(/^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}|~{3,})\s*([^\s`{,:]*)[^`]*$/);
		if (start) open = { fence: start[2]!, indent: start[1]!.length, language: start[3] ? languageOf(start[3]) : null, lines: [] };
	}
	if (open) close();
	return blocks;
}
