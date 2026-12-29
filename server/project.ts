/** Which project a folder belongs to. Shared by the API and its clients. */

/** The path below the home folder, as its parts. Null outside a home folder. */
const belowHome = (path: string): string[] | null => {
	const home = path.match(/^\/(?:Users|home)\/[^/]+(\/.*)?$/);
	return home ? (home[1] ?? "").split("/").filter(Boolean) : null;
};

/**
 * The first folder under the home folder (~/shop/api/x -> "shop"), else the folder's own name. `folders` are folders
 * that hold projects, relative to the home folder: with "work/clients", ~/work/clients/shop/api -> "shop".
 */
export function projectOf(cwd: string | null | undefined, folders: string[] = []): string {
	if (!cwd) return "unknown";
	const parts = belowHome(cwd);
	if (parts === null) return cwd.split("/").filter(Boolean).pop() ?? "unknown";
	const holds = folders.map((f) => f.split("/")).filter((f) => f.every((name, i) => parts[i] === name)).sort((a, b) => b.length - a.length)[0];
	return (holds ? parts[holds.length] ?? holds[holds.length - 1] : parts[0]) ?? "home";
}

/** A folder that holds projects, as it is stored: relative to the home folder. Null when it is not inside one. */
export function projectFolder(path: string): string | null {
	const parts = belowHome(path);
	return parts && parts.length > 0 && !parts.includes("..") ? parts.join("/") : null;
}

/** A private folder, as it is stored: relative to the home folder, so that it fits every machine, or a full path outside one. */
export function privateFolder(path: string): string | null {
	const parts = path.split("/").filter(Boolean);
	return !path.startsWith("/") || parts.length === 0 || parts.includes("..") ? null : projectFolder(path) ?? `/${parts.join("/")}`;
}

/** Letters of either case, and both ways to write an accent, name the same folder on a Mac. Elsewhere this keeps too much private rather than too little. */
const folded = (path: string) => `${path.normalize("NFC").toLowerCase()}/`;

/** Whether work in this folder must not be stored. */
export function isPrivate(cwd: string | null | undefined, folders: string[]): boolean {
	if (!cwd || folders.length === 0) return false;
	const full = `/${cwd.split("/").filter(Boolean).join("/")}`, below = belowHome(full)?.join("/");
	return folders.some((f) => folded(f.startsWith("/") ? full : below ?? "").startsWith(folded(f)));
}

/** Whether a stored project name came from the folder. A name that someone chose is not in the path. */
export const isAutomatic = (project: string, cwd: string) => project === "home" || project === "unknown" || cwd.split("/").includes(project);
