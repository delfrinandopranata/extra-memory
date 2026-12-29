/** The command was typed wrong: exit code 2. */
export class UsageError extends Error {}
/** The memory runs a version that does not know what this command needs. */
export class OldMemoryError extends Error {}
