// VM-Q8 (by: user, 2026-12-08): the receiving side's rsync rules of both copies of a VM's folders (the hourly copy,
// HRLY-R6, and pull-vm-logs, VM-D9). A root in the VM can write any file there, and git run on the host's copy would
// obey a VM-written `.git/config` (core.pager, core.fsmonitor…) as the user. The host's rsync checks the sender's
// list against these rules itself (never --trust-sender), so a hostile sender can't skip them.

/**
 * The director's folder keeps its own repo's history (HEAD, refs, objects: what `git log` reads, with git's
 * defaults) and leaves out every file that can make git run something or read elsewhere. rsync takes the first rule
 * that matches; `/` is the copied folder.
 */
const DIRECTOR_REPO_RULES = [
  "+ /.git/",
  "- /.git/config",
  "- /.git/config.worktree",
  "- /.git/hooks/",
  "- /.git/info/",
  "- /.git/modules/",
  "- /.git/worktrees/",
  "- /.git/commondir",
  "- /.git/objects/info/alternates",
  "- /.git/objects/info/http-alternates",
  "+ /.git/HEAD",
];

/** Every other `.git` (a file or a folder, at any depth), and every file named HEAD: without one, git sees no repo. */
const NO_REPO_RULES = ["- .git", "- HEAD"];

/** VM-Q8: rsync's --filter arguments for one copied folder; `directorRepo` for the director's folder (VM-R14). */
export const receiverFilterArgs = ({ directorRepo }) =>
  [...(directorRepo ? DIRECTOR_REPO_RULES : []), ...NO_REPO_RULES].map((rule) => `--filter=${rule}`);

/** VM-Q8: the note for a folder that already holds a VM-written git config, copied before these rules. */
export const copiedGitConfigNote = (path) =>
  `${path} was copied from the VM before git's command files were left out: never run git in that folder (move or delete that file by hand)`;
