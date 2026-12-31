/** `extra-memory move`: puts one session in another project. */
import { api, type ClientConfig } from "../client/common";

interface Moved { session_id: string; project: string; to: string; events: number; new_project: boolean }

export async function move(config: ClientConfig, id: string, to: string): Promise<{ data: Moved; text: string }> {
	const data = await api<Moved>(config, "/x/session/move", { body: { id, to }, timeoutMs: 60_000 });
	if (data.project === data.to) return { data, text: `Session ${data.session_id} is in project ${data.to}, and stays there, whatever its folder.` };
	return { data, text: `Moved session ${data.session_id} (${data.events} events) from project ${data.project} to ${data.to}${data.new_project ? ", which is new" : ""}. What it still does goes there too.\n`
		+ `To move it back: extra-memory move ${data.session_id} ${/^[\w.-]+$/.test(data.project) ? data.project : `'${data.project.replaceAll("'", `'\\''`)}'`}` };
}
