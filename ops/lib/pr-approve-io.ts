import type { PrepareOptions } from "./pr-prepare-io.ts";

export const runApprove = (_config: object, _project: string, _digest: string, _options: PrepareOptions): { ok: boolean; error?: string } => ({ ok: false, error: "not built" });
