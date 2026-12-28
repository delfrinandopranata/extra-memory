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

/** Whether a stored project name came from the folder. A name that someone chose is not in the path. */
export const isAutomatic = (project: string, cwd: string) => project === "home" || project === "unknown" || cwd.split("/").includes(project);
