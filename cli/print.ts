/**
 * Stored text can hold the control codes of a terminal: a web page or a file that an AI tool read once. Printed as they
 * are, they could change the title, clear the screen, hide text or write to the clipboard. So every output passes here.
 */

/** Colors go. Any other control character is shown as its symbol (ESC as ␛), and does nothing. Tabs and line ends stay. */
export const plain = (text: string) => text
	.replace(/\x1b\[[\d;:]*m/g, "")
	.replace(/\r\n/g, "\n")
	.replace(/[\x00-\x08\x0b-\x1f]/g, (c) => String.fromCharCode(0x2400 + c.charCodeAt(0)))
	.replace(/\x7f/g, "\u2421")
	.replace(/[\x80-\x9f]/g, "\ufffd");

/** JSON.stringify leaves these as they are. Escaped, a script reads the same text. */
export const plainJson = (data: unknown, indent = 2) => JSON.stringify(data, null, indent)
	.replace(/[\x7f-\x9f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export const print = (text: string) => console.log(plain(text));
export const warn = (text: string) => console.error(plain(text));
export const printResult = (data: unknown, text: string, json = false) => (json ? console.log(plainJson(data)) : print(text));
