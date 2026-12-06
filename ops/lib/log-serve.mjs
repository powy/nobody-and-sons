// The VM side of the log copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R9, HRLY-D7): the only command factory's
// per-VM key may run in the VM, and the authorized_keys lines that force it. Pure text; provision-vm installs both.
import { publicKeyLine } from "./vm-log-key-plan.mjs";

/** What the VM's nbs-log-serve answers to `check`: the rotation's test login (HRLY-D6) waits for exactly this line. */
export const LOG_SERVE_CHECK_ANSWER = "nbs-log-serve ok";

/** Where provision-vm installs the wrapper in the VM (HRLY-D7). */
export const LOG_SERVE_PATH = "/usr/local/libexec/nbs/log-serve";

/** HRLY-R6, R9: the folders served, relative to agent's home, written exactly as the copy asks for them. */
export const LOG_SOURCES = (project) => [".agent-workflow/logs/", ".claude/projects/", `director/${project}/`];

/**
 * HRLY-R9: one authorized_keys line per published key, forced to the wrapper, marked by the project's comment; null
 * when a published text isn't one ed25519 key.
 * @param {string[]} publishedTexts the published halves (HRLY-D5)
 * @param {string} project
 */
export const logKeyAuthorizedLines = (publishedTexts, project) => {
  const keys = publishedTexts.map((text) => publicKeyLine(text, project));
  if (keys.some((key) => key === null)) return null;
  return keys.map((key) => `restrict,command="${LOG_SERVE_PATH} ${project}" ${key.trim()}`);
};

/**
 * HRLY-D7: the wrapper, a POSIX shell script run by sshd as the key's forced command, the project as its argument and
 * the client's command in SSH_ORIGINAL_COMMAND. It never globs (set -f) and refuses any character a shell would act on,
 * so the command can be split into words safely; anything not on its lists is refused with exit 1 and nothing on stdout.
 */
export const logServeScript = () =>
  [
    "#!/bin/sh",
    "# nbs-log-serve: written by nobody-and-sons ops/provision-vm.mjs (HRLY-R9, HRLY-D7). Change the script, not this file.",
    "# The only command the factory's log-copy key may run here: `check`, or rsync sending (never receiving) one of",
    "# three folders of this home. It never reads the Claude login or the push key, and never deletes anything.",
    "set -f",
    'deny() { echo "nbs-log-serve: refused" >&2; exit 1; }',
    'project=${1-}',
    'case "$project" in ""|-*|*[!a-z0-9-]*) deny ;; esac',
    'cmd=${SSH_ORIGINAL_COMMAND-}',
    "# Letters, digits and . / = _ - separated by single spaces: no quote, substitution, glob, tab or newline.",
    'case "$cmd" in ""|*[!A-Za-z0-9./=_\\ -]*|*"  "*|" "*|*" ") deny ;; esac',
    'if [ "$cmd" = check ]; then echo "nbs-log-serve ok"; exit 0; fi',
    "set -- $cmd",
    '[ "$#" -ge 5 ] && [ "$1" = rsync ] && [ "$2" = --server ] && [ "$3" = --sender ] || deny',
    "shift 3",
    "opts=",
    "# Options: a fixed list. Short flags only among b n r t v before the capability string that follows e (never s, L or k).",
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    "    .) shift; break ;;",
    '    --timeout=*) case "${1#--timeout=}" in ""|*[!0-9]*) deny ;; esac ;;',
    "    --ignore-missing-args) ;;",
    '    --backup-dir) [ "$#" -ge 2 ] || deny; opts="$opts $1"; shift ;;',
    '    -[!-]*) f=${1#-}; f=${f%%e*}; case "$f" in *[!bnrtv]*) deny ;; esac ;;',
    "    *) deny ;;",
    "  esac",
    '  opts="$opts $1"',
    "  shift",
    "done",
    '[ "$#" -ge 1 ] || deny',
    "# Whether any part of a path under this home is a link (the folders served must be plain ones).",
    'haslink() { q=$1; while :; do [ -L "$HOME/$q" ] && return 0; case "$q" in */*) q=${q%/*} ;; *) return 1 ;; esac; done; }',
    "# The highest missing part of a path that doesn't exist.",
    'missing() { q=$1; while case "$q" in */*) [ ! -e "$HOME/${q%/*}" ] ;; *) false ;; esac; do q=${q%/*}; done; echo "$q"; }',
    "paths=",
    'for p in "$@"; do',
    '  case "$p" in .agent-workflow/logs/|.claude/projects/|"director/$project/") ;; *) deny ;; esac',
    '  haslink "${p%/}" && deny',
    "  # A folder that doesn't exist yet: its highest missing part is asked for, without a slash, which",
    "  # --ignore-missing-args skips (rsync fails on a missing folder with a slash, or under a missing parent).",
    '  if [ -e "$HOME/${p%/}" ]; then paths="$paths $p"; else paths="$paths $(missing "${p%/}")"; fi',
    "done",
    'cd "$HOME" || deny',
    "exec rsync --server --sender $opts . $paths",
    "",
  ].join("\n");
