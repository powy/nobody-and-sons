// The VM side of the log copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R9, HRLY-D7): the only command factory's
// per-VM key may run in the VM, the rsync daemon settings it runs with, and the authorized_keys lines that force it.
// Pure text; provision-vm installs them.
import { AGENT, NODE_BIN } from "./layout.mjs";
import { publicKeyLine } from "./vm-log-key-plan.mjs";

/** What the VM's nbs-log-serve answers to `check`: the rotation's test login (HRLY-D6) waits for exactly this line. */
export const LOG_SERVE_CHECK_ANSWER = "nbs-log-serve ok";

/** Where provision-vm installs the wrapper and its rsync settings in the VM (HRLY-D7), root-owned. */
export const LOG_SERVE_PATH = "/usr/local/libexec/nbs/log-serve";
export const LOG_SERVE_CONFIG_PATH = "/usr/local/libexec/nbs/log-serve.conf";

const AGENT_HOME = `/home/${AGENT}`;

/**
 * HRLY-R7, HRLY-D11: what `usage` runs: the base image's pinned ccusage with the factory's Node, by absolute paths (no
 * PATH), from the cached prices (no network), as JSON.
 */
export const USAGE_COMMAND = `${NODE_BIN} ${AGENT_HOME}/.local/share/nbs/ccusage/node_modules/ccusage/src/cli.js daily --json --offline`;

/** The one command the wrapper serves besides `check` and `usage`: rsync's daemon over SSH, as a client's `host::module` asks it. */
export const DAEMON_COMMAND = "rsync --server --daemon .";

/**
 * HRLY-R6, R9: the folders served, one read-only rsync module each, and where the copy puts them in the project's
 * archive (the same folders as pull-vm-logs, VM-D9).
 * @param {string} project
 */
export const LOG_MODULES = (project) => [
  { module: "agent-workflow-logs", path: ".agent-workflow/logs", to: "vm-logs/agent-workflow" },
  { module: "claude-projects", path: ".claude/projects", to: "vm-logs/claude" },
  { module: "director", path: `director/${project}`, to: "state" },
];

/**
 * HRLY-D7: the rsync daemon's settings. Daemon mode cuts every path and merge-file name the client sends down to its
 * module (the client's filter rules can't open another file); read only, so nothing is written or deleted; options
 * that follow links, read devices or a file list, or delete are refused; the modules aren't listed. Known limit: a
 * link the VM's own account puts inside a module is followed when a path names it (munging links protects a
 * receiving daemon, not this sending one); that account can already copy any of its files into its logs. `home` is
 * for tests only.
 */
export const logServeConfig = (project, home = AGENT_HOME) =>
  [
    "# nbs-log-serve's rsync settings: written by nobody-and-sons ops/provision-vm.mjs (HRLY-R9, HRLY-D7).",
    "# Change the script, not this file.",
    "use chroot = no",
    "read only = yes",
    "write only = no",
    "list = no",
    "munge symlinks = yes",
    "numeric ids = yes",
    "timeout = 600",
    "refuse options = delete* remove-source-files copy-links copy-dirlinks copy-unsafe-links keep-dirlinks copy-devices files-from",
    ...LOG_MODULES(project).flatMap(({ module, path }) => ["", `[${module}]`, `  path = ${home}/${path}`]),
    "",
  ].join("\n");

/**
 * HRLY-R9: one authorized_keys line per published key, usable only from the host's bridge address, forced to the
 * wrapper, marked by the project's comment; null when a published text isn't one ed25519 key.
 * @param {string[]} publishedTexts the published halves (HRLY-D5)
 * @param {string} project
 * @param {string} hostAddress the host's address on libvirt's network, where factory's connections come from
 */
export const logKeyAuthorizedLines = (publishedTexts, project, hostAddress) => {
  const keys = publishedTexts.map((text) => publicKeyLine(text, project));
  if (keys.some((key) => key === null)) return null;
  return keys.map((key) => `from="${hostAddress}",restrict,command="${LOG_SERVE_PATH} ${project}" ${key.trim()}`);
};

const singleQuoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * HRLY-D7: the wrapper, a POSIX shell script run by sshd as the key's forced command, the project as its argument and
 * the client's command in SSH_ORIGINAL_COMMAND. It serves `check`, `usage`, or rsync's daemon with the settings above; anything
 * else is refused with exit 1 and nothing on stdout. A served folder that is (or lies under) a link is refused; a
 * missing one is made, empty, so it is served as nothing. `usage` runs ccusage (HRLY-D11). `configPath` and
 * `usageCommand` are for tests only.
 */
export const logServeScript = (project, configPath = LOG_SERVE_CONFIG_PATH, usageCommand = USAGE_COMMAND) =>
  [
    "#!/bin/sh",
    "# nbs-log-serve: written by nobody-and-sons ops/provision-vm.mjs (HRLY-R9, HRLY-D7). Change the script, not this file.",
    "# The only commands the factory's log-copy key may run here: `check`, `usage` (ccusage's report), or rsync's daemon",
    `# serving three folders of this home, read-only (${LOG_SERVE_CONFIG_PATH}). Never the Claude login or the push key;`,
    "# nothing is deleted.",
    "set -f",
    'deny() { echo "nbs-log-serve: refused" >&2; exit 1; }',
    `[ "\${1-}" = ${singleQuoted(project)} ] || deny`,
    'cmd=${SSH_ORIGINAL_COMMAND-}',
    `if [ "$cmd" = check ]; then echo ${singleQuoted(LOG_SERVE_CHECK_ANSWER)}; exit 0; fi`,
    `if [ "$cmd" = usage ]; then cd "$HOME" || deny; exec ${usageCommand}; fi`,
    `[ "$cmd" = ${singleQuoted(DAEMON_COMMAND)} ] || deny`,
    'cd "$HOME" || deny',
    "# Whether any part of a path under this home is a link: the folders served must be plain ones.",
    'haslink() { q=$1; while :; do [ -L "$HOME/$q" ] && return 0; case "$q" in */*) q=${q%/*} ;; *) return 1 ;; esac; done; }',
    ...LOG_MODULES(project).map(({ path }) => `haslink ${singleQuoted(path)} && deny`),
    "umask 077",
    `mkdir -p ${LOG_MODULES(project).map(({ path }) => singleQuoted(path)).join(" ")} || deny`,
    `exec rsync --server --daemon --config=${configPath} .`,
    "",
  ].join("\n");
