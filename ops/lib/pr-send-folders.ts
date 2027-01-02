// Where nbs pr keeps what it prepared and sent for one project, in the user's state folder (spec
// docs/specs/SND-send-without-typing.md, Contracts).
import { join } from "node:path";

export type SendFolders = {
  /** the plans --prepare wrote (SND-R6) */
  plans: string;
  /** the plans --approve used (SND-R7) */
  sent: string;
  /** the file with one line per send or retitle (SND-R11) */
  log: string;
};

/** root: userStatePaths' sent, which each caller asks itself (LAY-R6). */
export const sendFolders = (root: string, project: string): SendFolders => {
  const folder = join(root, project);
  return { plans: join(folder, "plans"), sent: join(folder, "sent"), log: join(folder, "sent.jsonl") };
};
