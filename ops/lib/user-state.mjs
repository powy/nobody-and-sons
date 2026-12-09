// The user's run logs and state folder (spec docs/specs/LAY-layout.md, LAY-R6, slice LAY-S4): with the split layout,
// the instance folder's state/, which install-host's folder holds (LAY-R4). Each writer makes its own sub-folder, as the user,
// private; never the instance folder itself.
import { lstatSync } from "node:fs";
import { instanceFolder, usesWorkspaces } from "./layout.mjs";

/** LAY-R6: why the user's state can't be written yet (the instance folder missing, a link or not a folder), or null. */
export const userStateRefusal = (config) => {
  if (!usesWorkspaces(config)) return null;
  const folder = instanceFolder(config);
  let stat;
  try {
    stat = lstatSync(folder);
  } catch (error) {
    if (error.code !== "ENOENT") return `${folder} can't be read: ${error.message}`;
    return `${folder} is missing: run install-host first (it makes the factory root's folders, LAY-R4)`;
  }
  return stat.isDirectory() && !stat.isSymbolicLink() ? null : `${folder} is not a folder (or is a link): fix it, then run install-host`;
};
