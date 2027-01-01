/** `extra-memory session <id> --html`: a whole session as one web page, without scripts or anything from the network, to share or print. */
import { plain } from "./print";
import { type Entry, withoutTags } from "./transcript";

export const escape = (text: unknown) => plain(String(text ?? "")).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (text: unknown, max: number) => {
	const one = String(text ?? "").replace(/\s+/g, " ").trim();
	return escape(one.length > max ? `${one.slice(0, max)}…` : one);
};
const minute = (ts: string) => `<time datetime="${escape(ts)}">${escape(ts.slice(0, 16).replace("T", " "))}</time>`;

const STYLE = `:root{color-scheme:light dark;--bg:#fff;--text:#1f2328;--soft:#57606a;--line:#8c959f;--link:#0b5fa5;--box:#f6f8fa}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--text:#e6edf3;--soft:#a3adb8;--line:#6e7681;--link:#7cc0ff;--box:#1b2027}}
@media print{:root{--bg:#fff;--text:#000;--soft:#444;--line:#888;--link:#000;--box:#fff}}
*{box-sizing:border-box}body{margin:0 auto;max-width:52rem;padding:1.5rem 1rem;background:var(--bg);color:var(--text);font:1rem/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
h1{font-size:1.5rem;line-height:1.3}h2{font-size:.95rem;margin:0 0 .25rem}h2 time,.soft{color:var(--soft);font-weight:400}.soft{margin:0}
section{margin:1.25rem 0}.prompt{border-left:4px solid var(--link);background:var(--box);padding:.75rem 1rem}.said{white-space:pre-wrap;margin:0}
details{border:1px solid var(--line);border-radius:.4rem;padding:.4rem .75rem;margin:.5rem 0}summary{cursor:pointer;font-size:.9rem}:focus-visible{outline:3px solid var(--link);outline-offset:2px}
pre{white-space:pre-wrap;margin:.5rem 0;font:.85rem/1.45 ui-monospace,monospace}`;

function entry(e: Entry): string {
	if (e.kind === "tool") return `<details><summary><b>${escape(e.tool ?? "Tool")}</b> ${line(e.text, 100)}</summary><p class="soft">${minute(e.ts)}</p><pre dir="auto">${escape(e.text)}</pre></details>`;
	return `<section class="${e.kind === "prompt" ? "prompt" : "reply"}"><h2>${e.kind === "prompt" ? "Prompt" : "Reply"} ${minute(e.ts)}</h2><p class="said" dir="auto">${escape(e.text.trim())}</p></section>`;
}

/** A whole page. `title` and `body` are HTML. */
export const page = (title: string, body: string, style = "") => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title><style>${STYLE}${style}</style></head>
<body><main>${body}
</main></body></html>`;

export function webPage(session: Record<string, any>, events: Entry[]): string {
	const title = line(session.first_prompt ?? session.session_id, 80), { work, tags } = withoutTags(events);
	return page(title, `<h1 dir="auto">${title}</h1><p class="soft">${escape(session.project)}, on ${escape(session.machine)}${session.client ? ` (${escape(session.client)})` : ""}, ${minute(session.first_ts)} to ${minute(session.last_ts)} UTC${tags.length > 0 ? `, ${escape(tags.join(" "))}` : ""}</p>
${work.map(entry).join("\n")}`);
}
