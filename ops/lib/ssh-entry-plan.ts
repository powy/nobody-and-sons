// create-vm's SSH entry for the user (spec docs/specs/VM-project-vm.md, VM-R16, VM-Q9, VM-Q10): the pure plan,
// from what was observed in the user's ~/.ssh. One file per VM in ~/.ssh/config.d/, pulled in by one Include line
// at the top of ~/.ssh/config. The factory owns the entry files whole; of the user's own file it adds that line only.

type Observed = { kind: string; text?: string; mode?: number; backedUp?: boolean };
/**
 * entryText: null when the VM has no address (shut off, no lease); kinds: missing, file, dir, link, other, hardlinked,
 * unreadable, not-utf8; backedUp: a config.bak-* holds the same bytes.
 */
type EntryInputs = { project: string; entryText: string | null; stamp: string; observed: { error?: string; sshDir: Observed; config: Observed; configDir: Observed; entry: Observed } };
type EntryAction = { type: string; description: string; [key: string]: unknown };

/** The line ~/.ssh/config needs, before any Host or Match block (VM-Q9: only the factory's files, never another tool's). */
export const ENTRY_INCLUDE = "Include config.d/nbs-*";

/** The entry's file name in ~/.ssh/config.d/: the VM's name, so the include's glob takes it. */
export const entryFileName = (project: string) => `nbs-${project}`;

// A keyword line of ssh_config: the keyword in any case, then spaces or one "=" (with optional spaces), then its value.
const keywordLine = (line: string) => line.trim().match(/^([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/);
const BLOCK_KEYWORDS = ["host", "match"];
// A value's words, without the double quotes ssh_config allows around each.
const words = (value: string) => value.trim().split(/\s+/).map((word) => word.replace(/^"(.*)"$/, "$1"));
// The include's path as ssh_config may spell it: relative to ~/.ssh, or with ~/.ssh/ before it.
const OUR_INCLUDE_PATHS = ["config.d/nbs-*", "~/.ssh/config.d/nbs-*"];

/**
 * Where ~/.ssh/config pulls in the entries: "present" when an `Include config.d/nbs-*` line comes before the first
 * Host or Match line; "inBlock" when one is found only inside a block (it then applies only there); "absent".
 */
export const includeState = (text: string): "present" | "inBlock" | "absent" => {
  let inBlock = false;
  for (const line of text.split("\n")) {
    const match = keywordLine(line);
    if (!match) continue;
    const keyword = match[1].toLowerCase();
    if (BLOCK_KEYWORDS.includes(keyword)) inBlock = true;
    else if (keyword === "include" && words(match[2]).some((path) => OUR_INCLUDE_PATHS.includes(path))) return inBlock ? "inBlock" : "present";
  }
  return "absent";
};

/**
 * Whether ~/.ssh/config has its own block for the VM: a Host line naming it literally (quoted or not), or a Match line
 * whose host criterion names it. A pattern such as `Host *` doesn't count.
 */
export const hasOwnBlock = (text: string, host: string) =>
  text.split("\n").some((line) => {
    const match = keywordLine(line);
    if (match === null) return false;
    const keyword = match[1].toLowerCase();
    const values = words(match[2]);
    if (keyword === "host") return values.includes(host);
    if (keyword !== "match") return false;
    // Match host a,b … : the criterion's values are comma-separated.
    const index = values.findIndex((word) => word.toLowerCase() === "host");
    return index >= 0 && (values[index + 1] ?? "").split(",").includes(host);
  });

const byHand = (entryText: string) => `To add by hand: the line ${ENTRY_INCLUDE} at the top of ~/.ssh/config, and this entry in ~/.ssh/config.d/:\n${entryText.trimEnd()}`;
const KIND_WORDS: Record<string, string> = { link: "a link", other: "neither a file nor a folder", missing: "missing", hardlinked: "a file with other hard links (a rewrite would detach it)", unreadable: "unreadable", "not-utf8": "not plain UTF-8 text (a rewrite could change its bytes)" };

/**
 * The plan of the SSH entry step: actions (in order) and notes.
 */
export const planSshEntry = ({ project, entryText, stamp, observed }: EntryInputs): { actions: EntryAction[]; notes: string[] } => {
  const host = entryFileName(project);
  if (entryText === null) return { actions: [], notes: [`${host} has no address (shut off, or no lease yet): its SSH entry is written at the next run of create-vm once it runs.`] };
  if (observed.error) return { actions: [], notes: [`~/.ssh could not be read (${observed.error}): nothing written. ${byHand(entryText)}`] };
  const { sshDir, config, configDir, entry } = observed;
  // Never through a link, nor over anything that isn't what it should be: nothing written, the entry printed.
  const wrong = [
    sshDir.kind !== "dir" && `~/.ssh is ${KIND_WORDS[sshDir.kind] ?? sshDir.kind}`,
    !["file", "missing"].includes(config.kind) && `~/.ssh/config is ${KIND_WORDS[config.kind] ?? config.kind}`,
    !["dir", "missing"].includes(configDir.kind) && `~/.ssh/config.d is ${KIND_WORDS[configDir.kind] ?? configDir.kind}`,
    !["file", "missing"].includes(entry.kind) && `~/.ssh/config.d/${host} is ${KIND_WORDS[entry.kind] ?? entry.kind}`,
  ].filter(Boolean);
  if (wrong.length) return { actions: [], notes: [`${wrong.join("; ")}: nothing written in ~/.ssh (never through a link). ${byHand(entryText)}`] };
  // A file was read as text (the observer gives a file its text and mode).
  const configText = config.kind === "file" ? (config.text as string) : "";
  // VM-Q10: the user's own block for this VM is never edited; the entry waits until they remove it.
  if (hasOwnBlock(configText, host))
    return { actions: [], notes: [`~/.ssh/config has your own Host ${host} block: nothing written in ~/.ssh; remove that block, then run create-vm again to get the factory's entry (VM-Q10).`] };
  const notes: string[] = [];
  const actions: EntryAction[] = [];
  if (configDir.kind === "missing") actions.push({ type: "sshMakeDir", name: "config.d", mode: 0o700, description: "create ~/.ssh/config.d (700)" });
  // A folder is observed with its mode.
  else if (((configDir.mode as number) & 0o077) !== 0) notes.push(`~/.ssh/config.d is ${(configDir.mode as number).toString(8)}: left as it is (your folder); 700 is usual.`);
  if (entry.kind !== "file" || entry.text !== entryText)
    actions.push({ type: "sshWriteEntry", name: host, temporary: `.${host}.tmp`, text: entryText, description: `${entry.kind === "file" ? "rewrite" : "write"} ~/.ssh/config.d/${host} (600): Host ${host}` });
  const include = includeState(configText);
  if (include === "inBlock") notes.push(`~/.ssh/config has ${ENTRY_INCLUDE} only inside a Host or Match block, where it applies to that block alone: move it before the first block for the entries to work. Nothing added.`);
  if (include === "absent") {
    // One backup per content: when dotfiles keep dropping the line, the same file isn't copied again and again.
    if (config.kind === "file" && !config.backedUp) actions.push({ type: "sshBackupConfig", to: `config.bak-${stamp}`, description: `copy ~/.ssh/config to ~/.ssh/config.bak-${stamp} (600)` });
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
