// nbs pr <project> --retitle <branch> (spec docs/specs/SND-send-without-typing.md, SND-R10, SND-R11).
import type { PrepareOptions } from "./pr-prepare-io.ts";

export type RetitleOptions = PrepareOptions & { confirm: (lines: string[]) => boolean };

export const runRetitle = (_config: object, _project: string, _branch: string, _options: RetitleOptions): { ok: boolean; error?: string } => ({ ok: false, error: "not built yet" });
