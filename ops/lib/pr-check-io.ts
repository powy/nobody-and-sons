// nbs pr <project> --check (spec docs/specs/SND-send-without-typing.md, SND-R2, SND-R12), run as the user: the checks
// of a batch (pr-batch-io.mjs) and their list. It asks nothing and sends nothing.

export type CheckOptions = {
  /** has factory write a fresh branches.bundle (ADR-0015's wrapper) */
  bundle: () => { ok: boolean; error?: string };
  factoryUid: number;
  /** the gh command */
  gh: string;
  say: (line: string) => void;
  /** the time each network command gets */
  timeoutMs?: number;
};

export const runCheck = (_config: object, _project: string, _branches: string[], _options: CheckOptions): { ok: boolean; error?: string } => ({ ok: false, error: "not built yet" });
