/** Which past sessions changed a file, or named it in a tool call. */

/** Tool calls that write a file, by the names that the supported AI tools give them. */
export const EDIT_TOOLS = ["apply_patch", "create", "create_file", "delete_file", "edit", "edit_file", "multiedit", "notebookedit", "patch", "replace",
	"search_replace", "str_replace", "str_replace_editor", "strreplace", "write", "write_file"];

/** A path as it is compared: forward slashes, no "./" in front, no slash at the end. */
export const cleanPath = (path: string) => path.trim().replace(/\\+/g, "/").replace(/^(?:\.\/+)+/, "").replace(/\/{2,}/g, "/").replace(/(.)\/+$/, "$1");

/**
 * A regular expression (Postgres, any case) for the input of an edit tool that changes this file. Only the field with the path,
 * or the header of a patch, counts: a new text that merely mentions the file does not. The path may lie in any folder.
 */
export function editPattern(path: string): string {
	const file = path.split("/").map((part) => part.replace(/[^\p{L}\p{N}_ ]/gu, "\\$&")).join("[/\\\\]{1,2}");
	return `"(file_?path|path|notebook_?path|target_file|filename)"\\s*:\\s*"([^"]*[/\\\\])?${file}"`
		+ `|\\*\\*\\* (Add|Update|Delete) File: ([^\\n\\\\"]*/)?${file}\\s*(\\n|\\\\[nr]|"|$)`;
}
