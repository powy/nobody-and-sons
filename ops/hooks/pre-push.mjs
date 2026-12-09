#!/usr/bin/env node
// pre-push guard of the user's checkout of this repo (docs/todo.md): main reaches GitHub only through a merged PR
// (ADR-0017: Mergify's queue merges on GitHub's side), while main may still go anywhere else, such as the nbs dev VM.
// GitHub Free has no branch protection on private repos, so this local hook is the guard (ADR-0011).
//
// Installed by `node ops/install-pre-push.mjs`, which copies this file from the checkout's `main` (never from the
// working tree: an old commit has no hook, and an agent's branch could change it) into .git/hooks/pre-push.mjs, with a
// small shell wrapper .git/hooks/pre-push. Run it again after a merge that changes this file. It must stay a single
// file with no imports outside node:.
//
// Git runs it with the remote's name and URL as arguments, and one line per ref on stdin:
// "<local ref> <local sha> <remote ref> <remote sha>". A non-zero exit refuses the whole push.
// An SSH host (scp form or ssh://) is resolved through `ssh -G`, so an alias of ~/.ssh/config pointing to GitHub
// counts; `url.<base>.insteadOf` rewrites are applied by Git before the hook runs. Any host ending in github.com
// counts, a trailing dot ignored. Scope: main is refused toward every GitHub repo, not only this one's.
// What it can't cover: other clones (they have no hook), and changes made without git push (GitHub's web editor,
// its API, a merge outside the queue). The alias lookup is plain `ssh -G`: an alias defined only in a config given
// by core.sshCommand or GIT_SSH_COMMAND (-F) isn't resolved, and when ssh -G fails the host is taken as written.
// A checkout with the earlier link (.git/hooks/pre-push -> ops/hooks/pre-push.mjs): remove the link, then install.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const normalHost = (host) => host.toLowerCase().replace(/\.+$/, "");

/** The host of a remote URL and whether SSH reaches it: a URL with a scheme, or Git's scp form `[user@]host:path`
 * (also bracketed, `[user@host]:path`); null for a path. */
const hostOf = (url) => {
  if (url.includes("://")) {
    try {
      const parsed = new URL(url);
      return { host: parsed.hostname, ssh: parsed.protocol === "ssh:" || parsed.protocol === "git+ssh:" };
    } catch {
      return null;
    }
  }
  const bracketed = /^\[(?:[^@\]]+@)?([^\]]+)\]:/.exec(url);
  if (bracketed) return { host: bracketed[1].replace(/^([^:]+):\d+$/, "$1"), ssh: true };
  const scp = /^(?:[^@/]+@)?([^:/[\]]+):/.exec(url);
  return scp ? { host: scp[1], ssh: true } : null;
};

const isGitHubHost = (host) => host === "github.com" || host.endsWith(".github.com");

/**
 * True when the push goes to GitHub.
 * @param {string} url the remote's URL
 * @param {(host: string) => string} resolveSshHost the real host name of an SSH host (an alias resolved); the hook
 *   passes `ssh -G`, tests a function
 */
export const isGitHubUrl = (url, resolveSshHost = (host) => host) => {
  const found = hostOf(url);
  if (!found) return false;
  return isGitHubHost(normalHost(found.host)) || (found.ssh && isGitHubHost(normalHost(resolveSshHost(found.host))));
};

/** The host name ssh would connect to for `host` (`ssh -G`, offline); the host itself when ssh can't say. */
export const sshHostName = (host) => {
  if (host.startsWith("-")) return host;
  const run = spawnSync("ssh", ["-G", host], { encoding: "utf8", timeout: 10000 });
  const line = run.status === 0 ? run.stdout.split("\n").find((entry) => entry.startsWith("hostname ")) : null;
  return line ? line.slice("hostname ".length).trim() : host;
};

/**
 * Why this push must be refused: one message per ref that would change main on GitHub, or per line that can't be
 * read (toward GitHub only); an empty list lets the push through.
 * @param {string} url the remote's URL, as Git gives it
 * @param {string} input the hook's stdin
 * @param {(host: string) => string} [resolveSshHost] as for isGitHubUrl
 * @returns {string[]}
 */
export const pushRefusals = (url, input, resolveSshHost = (host) => host) => {
  if (!isGitHubUrl(url, resolveSshHost)) return [];
  return input
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      const fields = line.trim().split(" ");
      if (fields.length !== 4) return [`pre-push: can't read the line ${JSON.stringify(line)}: the push to GitHub is refused`];
      return fields[2] === "refs/heads/main" ? [`pre-push: refs/heads/main on GitHub changes only through a merged PR (push a branch and open one)`] : [];
    });
};

const isMain = (() => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const refusals = pushRefusals(process.argv[3] ?? "", readFileSync(0, "utf8"), sshHostName);
  for (const refusal of refusals) process.stderr.write(`${refusal}\n`);
  process.exit(refusals.length ? 1 : 0);
}
