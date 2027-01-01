/** Which past sessions changed a file, or named it in a tool call. */

/** Tool calls that write a file, by the names that the supported AI tools give them. */
export const EDIT_TOOLS = ["append", "apply_patch", "ast_edit", "ast_smart_edit", "create", "create_file", "delete_file", "delete_line_range", "diff_edit", "edit", "edit_file", "edit_notebook", "editor", "file_edit_insert", "file_edit_replace_lines", "file_edit_replace_string", "file_editor", "hashline_edit", "insert_at_line", "morph", "multiedit", "notebookedit", "patch", "replace", "save",
	"search_replace", "str_replace", "str_replace_editor", "string_replace", "string_replace_lsp", "strreplace", "write", "write_file"];

/** A path as it is compared: forward slashes, no "./" in front, no slash at the end. */
export const cleanPath = (path: string) => path.trim().replace(/\\+/g, "/").replace(/^(?:\.\/+)+/, "").replace(/\/{2,}/g, "/").replace(/(.)\/+$/, "$1");

/**
 * A regular expression (Postgres, any case) for the input of an edit tool that changes this file. Only the field with the path,
 * or the header of a patch, counts: a new text that merely mentions the file does not. The path may lie in any folder.
 */
export function editPattern(path: string): string {
	const file = path.split("/").map((part) => part.replace(/[^\p{L}\p{N}_ ]/gu, "\\$&")).join("[/\\\\]{1,2}");
	return `"(file_?path|path|notebook_?path|target_file|filename)"\\s*:\\s*"([^"]*[/\\\\])?${file}"`
		+ `|(\\*\\*\\* (Add|Update|Delete) File:|@@:open) ([^\\n\\\\"]*/)?${file}\\s*(\\n|\\\\[nr]|"|$)`;
}

const PATH_FIELD = /(?<!\\)"(?:file_?path|path|notebook_?path|target_file|filename)"\s*:\s*"((?:[^"\\]|\\.)*)"/i;
const PATCH_HEADER = /(?:^|\n|\\n|")(?:\*\*\* (?:Add|Update|Delete) File:|@@:open) ((?:(?!\\[nr])[^\n\r"])+)/g;

/** The files that the input of an edit tool names. The input can be cut off, so it is not read as JSON. */
export function editedPaths(text: string): string[] {
	const field = text.match(PATH_FIELD)?.[1];
	if (field === undefined) return [...new Set([...text.matchAll(PATCH_HEADER)].map((m) => (m[1] ?? "").trim()).filter(Boolean))];
	try { return [JSON.parse(`"${field}"`) as string].filter((p) => p.trim()); } catch { return []; }
}

/** The path from the folder of the project, which is the same on every machine. A file outside it keeps its full path. */
export function pathInProject(path: string, cwd: string | null, project: string): string {
	const full = cleanPath(path), from = cleanPath(cwd ?? "");
	const absolute = /^(?:\/|[A-Za-z]:\/|~)/.test(full);
	if (!absolute && !from) return full;
	const parts: string[] = [];
	for (const part of (absolute ? full : `${from}/${full}`).split("/")) {
		if (part === "..") parts.pop();
		else if (part !== ".") parts.push(part);
	}
	const root = from.split("/"), at = root.indexOf(project);
	const top = at > 0 ? root.slice(0, at + 1) : root;
	return parts.length > top.length && top.every((name, i) => parts[i] === name) ? parts.slice(top.length).join("/") : parts.join("/");
}
