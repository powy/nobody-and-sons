// Where nbs pr keeps what it prepared and sent for one project, in the user's state folder (spec
// docs/specs/SND-send-without-typing.md, Contracts).
import { homedir } from "node:os";
import { join } from "node:path";
import { userStatePaths } from "./layout.mjs";

export type SendFolders = {
  /** the plans --prepare wrote (SND-R6) */
  plans: string;
  /** the plans --approve used (SND-R7) */
  sent: string;
};

export const sendFolders = (config: object, project: string): SendFolders => {
  const folder = join(userStatePaths(config, process.env, homedir()).sent, project);
  return { plans: join(folder, "plans"), sent: join(folder, "sent") };
};
