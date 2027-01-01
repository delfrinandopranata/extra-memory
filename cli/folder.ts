/** `extra-memory export <folder> --markdown`: one Markdown document per session, to read without extra-memory. */
import { createHash } from "node:crypto";
import { chmod, mkdir, readdir, rename, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { FileError } from "./files";
import { transcript } from "./transcript";
import { OldMemoryError } from "./usage";

interface Session { session_id: string; project: string; first_ts: string; last_ts: string; first_prompt: string | null }

/** A name that every file system takes, and that is no hidden file. */
export function fileName(text: string, max: number): string {
	const name = [...text.normalize("NFC").replace(/[\p{C}\s/\\:*?"<>|#^[\]]+/gu, " ").trim().replace(/^[. ]+/, "")].slice(0, max).join("").replace(/[. ]+$/, "").trim();
	return name || "session";
}

/** The end of a file name says which session it is: the first characters of an id can be the same for all sessions of one minute. */
const mark = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 8);

async function* allSessions(config: ClientConfig, project: string | undefined, tag?: string, time: { since?: string; until?: string } = {}): AsyncGenerator<Session> {
	const seen = new Set<string>(); // work that is stored meanwhile moves sessions to a later page
	for (let offset: number | null = 0; offset !== null;) {
		const page: { sessions: Session[]; next_offset?: number | null; tag?: string } = await api(config, `/x/sessions?${new URLSearchParams({ limit: "100", offset: String(offset), ...(project === undefined ? {} : { project }), ...(tag === undefined ? {} : { tag }), ...time })}`, { timeoutMs: 60_000 });
		if (page.next_offset === undefined || (tag !== undefined && !page.tag)) throw new OldMemoryError();
		for (const s of page.sessions) if (!seen.has(s.session_id)) { seen.add(s.session_id); yield s; }
		offset = page.next_offset;
	}
}

/** A file has the time of the last work in its session, so a second run writes only the sessions that went on. */
export async function exportMarkdown(config: ClientConfig, folder: string, project: string | undefined, force: boolean, tag?: string, time: { since?: string; until?: string } = {}) {
	if (await stat(folder).then((s) => !s.isDirectory(), () => false)) throw new FileError(`${folder} is a file. With --markdown, name a folder.`);
	const known = new Map<string, Map<string, string>>();
	let written = 0, unchanged = 0;
	for await (const s of allSessions(config, project, tag, time)) {
		const dir = join(folder, fileName(s.project, 80));
		let files = known.get(dir);
		if (!files) {
			await mkdir(dir, { recursive: true, mode: 0o700 });
			files = new Map((await readdir(dir)).flatMap((name): [string, string][] => { const id = name.match(/ ([0-9a-f]{8})\.md$/)?.[1]; return id ? [[id, name]] : []; }));
			known.set(dir, files);
		}
		const id = mark(s.session_id), file = join(dir, files.get(id) ?? `${s.first_ts.slice(0, 10)} ${fileName(s.first_prompt ?? "", 50)} ${id}.md`), time = new Date(s.last_ts);
		if (!force && await stat(file).then((f) => Math.abs(f.mtimeMs - time.getTime()) < 2000, () => false)) { unchanged++; continue; }
		const { text } = await transcript(config, s.session_id), partial = `${file}.partial`;
		await writeFile(partial, `${text}\n`, { mode: 0o600 });
		await chmod(partial, 0o600);
		await utimes(partial, time, time);
		await rename(partial, file);
		written++;
	}
	const total = written + unchanged;
	if (total === 0) return { data: { folder, sessions: 0, written, unchanged }, text: time.since ?? time.until ? "No session with work in that time was found." : tag !== undefined ? `No session ${project === undefined ? "" : `of project ${project} `}has the tag ${tag}.\nSee all tags with: extra-memory tag` : project === undefined ? "Nothing is stored yet." : `No session is stored for project ${project}.\nFind names with: extra-memory projects` };
	return { data: { folder, sessions: total, written, unchanged }, text: `Wrote ${written} of ${total} sessions to ${folder}, each to a file in the folder of its project.${unchanged > 0 ? ` The other ${unchanged} did not change.` : ""}\nAnyone who has this folder can read them. They are not encrypted, and a session that you delete from the memory stays there.` };
}
