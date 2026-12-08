// create-vm's SSH entry for the user (spec docs/specs/VM-project-vm.md, VM-R16, VM-Q9, VM-Q10): the pure plan,
// from what was observed in the user's ~/.ssh. One file per VM in ~/.ssh/config.d/, pulled in by one Include line
// at the top of ~/.ssh/config. The factory owns the entry files whole; of the user's own file it adds that line only.

/** The line ~/.ssh/config needs, before any Host or Match block (VM-Q9: only the factory's files, never another tool's). */
export const ENTRY_INCLUDE = "Include config.d/nbs-*";

/** The entry's file name in ~/.ssh/config.d/: the VM's name, so the include's glob takes it. */
export const entryFileName = (project) => `nbs-${project}`;

// A keyword line of ssh_config: the keyword in any case, then spaces or one "=" (with optional spaces), then its value.
const keywordLine = (line) => line.trim().match(/^([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/);
const BLOCK_KEYWORDS = ["host", "match"];

/**
 * Where ~/.ssh/config pulls in the entries: "present" when an `Include config.d/nbs-*` line comes before the first
 * Host or Match line; "inBlock" when one is found only inside a block (it then applies only there); "absent".
 */
export const includeState = (text) => {
  let inBlock = false;
  for (const line of text.split("\n")) {
    const match = keywordLine(line);
    if (!match) continue;
    const keyword = match[1].toLowerCase();
    if (BLOCK_KEYWORDS.includes(keyword)) inBlock = true;
    else if (keyword === "include" && match[2].trim().split(/\s+/).includes("config.d/nbs-*")) return inBlock ? "inBlock" : "present";
  }
  return "absent";
};

/** Whether ~/.ssh/config has its own Host line naming the VM literally (a pattern such as `Host *` doesn't count). */
export const hasOwnBlock = (text, host) =>
  text.split("\n").some((line) => {
    const match = keywordLine(line);
    return match !== null && match[1].toLowerCase() === "host" && match[2].trim().split(/\s+/).includes(host);
  });

const byHand = (entryText) => `To add by hand: the line ${ENTRY_INCLUDE} at the top of ~/.ssh/config, and this entry in ~/.ssh/config.d/:\n${entryText.trimEnd()}`;
const KIND_WORDS = { link: "a link", other: "neither a file nor a folder", missing: "missing" };

/**
 * The plan of the SSH entry step: actions (in order) and notes.
 * @param {{project: string, entryText: string|null, stamp: string, observed: {sshDir: {kind: string},
 *   config: {kind: string, text?: string, mode?: number}, configDir: {kind: string, mode?: number},
 *   entry: {kind: string, text?: string}}}} inputs entryText: null when the VM has no address (shut off, no lease)
 * @returns {{actions: object[], notes: string[]}}
 */
export const planSshEntry = ({ project, entryText, stamp, observed }) => {
  const host = entryFileName(project);
  if (entryText === null) return { actions: [], notes: [`${host} has no address (shut off, or no lease yet): its SSH entry is written at the next run of create-vm once it runs.`] };
  const { sshDir, config, configDir, entry } = observed;
  // Never through a link, nor over anything that isn't what it should be: nothing written, the entry printed.
  const wrong = [
    sshDir.kind !== "dir" && `~/.ssh is ${KIND_WORDS[sshDir.kind] ?? sshDir.kind}`,
    !["file", "missing"].includes(config.kind) && `~/.ssh/config is ${KIND_WORDS[config.kind] ?? config.kind}`,
    !["dir", "missing"].includes(configDir.kind) && `~/.ssh/config.d is ${KIND_WORDS[configDir.kind] ?? configDir.kind}`,
    !["file", "missing"].includes(entry.kind) && `~/.ssh/config.d/${host} is ${KIND_WORDS[entry.kind] ?? entry.kind}`,
  ].filter(Boolean);
  if (wrong.length) return { actions: [], notes: [`${wrong.join("; ")}: nothing written in ~/.ssh (never through a link). ${byHand(entryText)}`] };
  const configText = config.kind === "file" ? config.text : "";
  // VM-Q10: the user's own block for this VM is never edited; the entry waits until they remove it.
  if (hasOwnBlock(configText, host))
    return { actions: [], notes: [`~/.ssh/config has your own Host ${host} block: nothing written in ~/.ssh; remove that block, then run create-vm again to get the factory's entry (VM-Q10).`] };
  const notes = [];
  const actions = [];
  if (configDir.kind === "missing") actions.push({ type: "sshMakeDir", name: "config.d", mode: 0o700, description: "create ~/.ssh/config.d (700)" });
  else if ((configDir.mode & 0o077) !== 0) notes.push(`~/.ssh/config.d is ${configDir.mode.toString(8)}: left as it is (your folder); 700 is usual.`);
  if (entry.kind !== "file" || entry.text !== entryText)
    actions.push({ type: "sshWriteEntry", name: host, temporary: `.${host}.tmp`, text: entryText, description: `${entry.kind === "file" ? "rewrite" : "write"} ~/.ssh/config.d/${host} (600): Host ${host}` });
  const include = includeState(configText);
  if (include === "inBlock") notes.push(`~/.ssh/config has ${ENTRY_INCLUDE} only inside a Host or Match block, where it applies to that block alone: move it before the first block for the entries to work. Nothing added.`);
  if (include === "absent") {
    if (config.kind === "file") actions.push({ type: "sshBackupConfig", to: `config.bak-${stamp}`, description: `copy ~/.ssh/config to ~/.ssh/config.bak-${stamp} (600)` });
    actions.push({
      type: "sshWriteConfig",
      text: `${ENTRY_INCLUDE}\n${configText}`,
      mode: config.kind === "file" ? config.mode : 0o600,
      description: config.kind === "file" ? `add ${ENTRY_INCLUDE} as the first line of ~/.ssh/config` : `create ~/.ssh/config (600) with ${ENTRY_INCLUDE}`,
    });
    notes.push(`If your dotfiles manage ~/.ssh/config, applying them may drop the line ${ENTRY_INCLUDE}; create-vm adds it again, but it belongs in your dotfiles' source.`);
  }
  return { actions, notes };
};
