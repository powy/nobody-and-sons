// The I/O of the move of the user's run logs into nbs-instance/state/ (spec docs/specs/LAY-layout.md, LAY-R6, LAY-R8,
// LAY-S5a): what planUserStateMoves needs, read as the user, and its steps, applied as the user.
import { chmodSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { instanceFolder, movedFromRecord, userStatePaths } from "./layout.mjs";
import { readRecordText } from "./moved-record-io.ts";
import { applyMoveAction, observeMove } from "./move-workspace-io.mjs";
import { reviewsLegacyMove, reviewsRename, userStateMoves } from "./user-state-move.ts";

type Config = { root: string; layout?: string };
type Env = Record<string, string | undefined>;

/** A folder as observed with lstat: {exists: false}, or its kind (a link is a "symlink", never followed). */
const observeFolder = (path: string): { exists: boolean; kind?: string } => {
  try {
    const stat = lstatSync(path);
    return { exists: true, kind: stat.isSymbolicLink() ? "symlink" : stat.isDirectory() ? "dir" : "other" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false };
    throw error;
  }
};

/** LAY-R8, PRV-D9: one of the user's moves observed as the user (no fsck: never Git repos). */
export const observeUserMove = (move: { from: string; to: string }): Record<string, unknown> => observeMove({ ...move, git: false }, { fsck: null, owner: process.getuid?.() });

/** LAY-R8: the facts planUserStateMoves needs, read as the user. */
export const observeUserState = (config: Config, env: Env, home: string, from: string | undefined): Record<string, unknown> =>
  // Review of LAY-S5a (m1): nothing to observe on the old layout (no instance folder); the plan stops on it.
  config.layout !== "split" ? { from } : ({
  from,
  record: readRecordText(movedFromRecord(config)),
  instance: observeFolder(instanceFolder(config) as string),
  state: observeFolder(userStatePaths(config, env, home).state as string),
  // PRV-D9: the reports' folder under its old name, and the old layout's folder against it.
  moves: Object.fromEntries(
    [...userStateMoves(config, env, home), reviewsRename(config, env, home), reviewsLegacyMove(config, env, home)]
      .filter((move) => move !== null)
      .map((move) => [move.what, observeUserMove(move)]),
  ),
});

/** LAY-R8: applies one action of the plan, as the user. */
export const applyUserStateAction = async (action: Record<string, unknown>): Promise<unknown> => {
  switch (action.type) {
    case "makeUserDir":
      mkdirSync(action.path as string, { mode: action.mode as number });
      return chmodSync(action.path as string, action.mode as number); // the umask may have taken bits off
    case "writeUserFile": {
      // Review of LAY-S5a (m5): a write cut short left <name>.nbs-write-<pid>.tmp: removed now (that exact pattern only).
      const path = action.path as string;
      const leftover = new RegExp(`^${basename(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.nbs-write-\\d+\\.tmp$`);
      for (const name of readdirSync(dirname(path))) if (leftover.test(name)) unlinkSync(join(dirname(path), name));
      // Written whole, then renamed into place: a reader never sees half a record.
      const temporary = `${path}.nbs-write-${process.pid}.tmp`;
      writeFileSync(temporary, action.content as string, { mode: 0o600, flag: "wx" });
      return renameSync(temporary, action.path as string);
    }
    default:
      return applyMoveAction(action, { fsck: () => undefined });
  }
};
