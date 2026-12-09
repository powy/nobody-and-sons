// The instance record's reading (spec docs/specs/WS-workspaces.md, WS-R6), shared by add-project and install-host.
import { observePath, readFileText } from "./host.mjs";
import { INSTANCE_RECORD } from "./layout.mjs";

/**
 * WS-R6: the record's text; anything there but a file reads as no record at all ("" stops: not {"path": …}).
 * @param {object} accounts readAccounts()
 * @returns {string|null|undefined} its text, null when missing, undefined when unreadable
 */
export const readInstanceRecord = (accounts) => {
  const observed = observePath(INSTANCE_RECORD, accounts);
  if (observed.exists && observed.kind !== "file") return "";
  return readFileText(INSTANCE_RECORD);
};
