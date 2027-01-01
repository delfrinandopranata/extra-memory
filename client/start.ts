/** What a new AI session on this machine gets from the memory: how many recent sessions, or nothing. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./common";

export const START = join(STATE_DIR, "start");
export const DEFAULT_START = 6, MAX_START = 15;

/** 0 when new sessions get nothing. A file that holds anything else counts as not there. */
export function startSessions(): number {
	const set = existsSync(START) ? readFileSync(START, "utf8").trim() : "";
	return /^\d{1,2}$/.test(set) && Number(set) <= MAX_START ? Number(set) : DEFAULT_START;
}
