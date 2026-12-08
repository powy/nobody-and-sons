#!/usr/bin/env node
// pre-push guard of the user's checkout of this repo (docs/todo.md): main reaches GitHub only through a merged PR
// (ADR-0017: Mergify's queue merges on GitHub's side), while main may still go anywhere else, such as the nbs dev VM.
// GitHub Free has no branch protection on private repos, so this local hook is the guard (ADR-0011).
//
// Install, once, from the checkout's root (a link, so the hook stays the versioned file):
//   ln -s ../../ops/hooks/pre-push.mjs .git/hooks/pre-push
// It runs with the user's own `node`, and must stay a single file with no imports outside node:.
//
// Git runs it with the remote's name and URL as arguments, and one line per ref on stdin:
// "<local ref> <local sha> <remote ref> <remote sha>". A non-zero exit refuses the whole push.
// Known limit: a remote written with an SSH host alias (`gh-alias:owner/repo`, from ~/.ssh/config) is not
// recognised as GitHub; `url.<base>.insteadOf` rewrites are, since Git applies them before the hook runs.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const GITHUB_HOSTS = new Set(["github.com", "ssh.github.com"]);

/** The host of a remote URL, lowercased: a URL with a scheme, or Git's scp form `[user@]host:path`; null for a path. */
const hostOf = (url) => {
  if (url.includes("://")) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  const scp = /^(?:[^@/]+@)?([^:/]+):/.exec(url);
  return scp ? scp[1].toLowerCase() : null;
};

/** True when the push goes to GitHub. */
export const isGitHubUrl = (url) => GITHUB_HOSTS.has(hostOf(url) ?? "");

/**
 * Why this push must be refused: one message per ref that would change main on GitHub, or per line that can't be
 * read (toward GitHub only); an empty list lets the push through.
 * @param {string} url the remote's URL, as Git gives it
 * @param {string} input the hook's stdin
 * @returns {string[]}
 */
export const pushRefusals = (url, input) => {
  if (!isGitHubUrl(url)) return [];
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
  const refusals = pushRefusals(process.argv[3] ?? "", readFileSync(0, "utf8"));
  for (const refusal of refusals) process.stderr.write(`${refusal}\n`);
  process.exit(refusals.length ? 1 : 0);
}
