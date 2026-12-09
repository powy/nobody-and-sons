// The I/O of the move of the user's run logs into nbs-instance/state/ (spec docs/specs/LAY-layout.md, LAY-R6, LAY-R8,
// LAY-S5a): what planUserStateMoves needs, read as the user, and its steps, applied as the user.
import { chmodSync, lstatSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { instanceFolder, movedFromRecord, userStatePaths } from "./layout.mjs";
import { readRecordText } from "./moved-record-io.ts";
import { applyMoveAction, observeMove } from "./move-workspace-io.mjs";
import { userStateMoves } from "./user-state-move.ts";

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

/** LAY-R8: the facts planUserStateMoves needs, read as the user. */
export const observeUserState = (config: Config, env: Env, home: string, from: string | undefined): Record<string, unknown> => ({
  from,
  record: readRecordText(movedFromRecord(config)),
  instance: observeFolder(instanceFolder(config) as string),
  state: observeFolder(userStatePaths(config, env, home).state as string),
  moves: Object.fromEntries(userStateMoves(config, env, home).map((move) => [move.what, observeMove({ ...move, git: false }, { fsck: null })])),
});

/** LAY-R8: applies one action of the plan, as the user. */
export const applyUserStateAction = async (action: Record<string, unknown>): Promise<unknown> => {
  switch (action.type) {
    case "makeUserDir":
      mkdirSync(action.path as string, { mode: action.mode as number });
      return chmodSync(action.path as string, action.mode as number); // the umask may have taken bits off
    case "writeUserFile": {
      // Written whole, then renamed into place: a reader never sees half a record.
      const temporary = `${action.path as string}.nbs-write-${process.pid}.tmp`;
      writeFileSync(temporary, action.content as string, { mode: 0o600, flag: "wx" });
      return renameSync(temporary, action.path as string);
    }
    default:
      return applyMoveAction(action, { fsck: () => undefined });
  }
};
