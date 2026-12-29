/** The command was typed wrong: exit code 2. */
export class UsageError extends Error {}
/** The memory runs a version that does not know what this command needs. */
export class OldMemoryError extends Error {}
/** The command was right, but what it is about does not fit: a private folder, or a project without sessions. The message says what to do. */
export class InputError extends Error {}
