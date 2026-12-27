// nbs pr <project> --ready (spec docs/specs/SND-send-without-typing.md, SND-R5), run as the user: the ready branches of
// the mailbox, found by the checks of a batch (pr-batch-io.mjs), then sent like one, after one approval.

export type ReadyOptions = {
  dryRun: boolean;
  /** has factory write a fresh branches.bundle (ADR-0015's wrapper) */
  bundle: () => { ok: boolean; error?: string };
  factoryUid: number;
  /** the gh command */
  gh: string;
  /** shows the lines and returns the user's answer (true: approved) */
  confirm: (lines: string[]) => boolean;
  /** PRM-R3's sync, first in every run (PRM-D21); its own dry run in a dry run */
  sync: (options: { dryRun: boolean }) => { ok: boolean; error?: string };
  /** one line for the user */
  say: (line: string) => void;
};

/** SND-R5: sends every ready branch of the mailbox, bases first, after one approval; nothing ready is no failure. */
export const runReady = (_config: object, _project: string, _options: ReadyOptions): { ok: boolean; error?: string } => ({ ok: false, error: "not built yet" });
