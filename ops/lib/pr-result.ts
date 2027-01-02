// How a run of nbs pr that prepares, approves or retitles ends (spec docs/specs/SND-send-without-typing.md).
import { printable } from "./pr-plan.mjs";

/** ok false: why, in error, as the user reads it. */
export type Result = { ok: boolean; error?: string };

/** A run that stops: its error may carry a VM's or GitHub's text, so its control characters are made visible. */
export const stop = (error: string): { ok: false; error: string } => ({ ok: false, error: printable(error) });
