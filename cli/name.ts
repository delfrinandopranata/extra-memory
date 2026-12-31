/** `extra-memory name`: a name for a session, shown in place of its first prompt. */
import { api, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

interface Named { session_id: string; project: string; name: string | null; before: string | null }

export async function name(config: ClientConfig, id: string, words: string[], remove: boolean): Promise<{ data: Named; text: string }> {
	const wanted = words.join(" ").trim();
	if (remove === (wanted !== "")) throw new UsageError(remove ? "give a name or --remove, not both" : "say the name: name <id> <words...>. To take it off: name <id> --remove");
	const data = await api<Named>(config, "/x/session/name", { body: { id, name: remove ? null : wanted }, timeoutMs: 10_000 });
	if (data.name !== null) return { data, text: `Session ${data.session_id} is now listed as: ${data.name}` };
	return { data, text: data.before === null ? `Session ${data.session_id} has no name.` : `Took the name off. Session ${data.session_id} is listed by its first prompt again.` };
}
