import { test } from "node:test";
import assert from "node:assert/strict";
import { isGitHubUrl, pushRefusals } from "./pre-push.mjs";

// The local pre-push guard of the user's checkout (docs/todo.md): main reaches GitHub only through a merged PR,
// while main may go anywhere else (the nbs dev VM's mailbox, a bare repo on the host).
const SHA = "a".repeat(40);
const ZERO = "0".repeat(40);
const line = (localRef, remoteRef, localSha = SHA) => `${localRef} ${localSha} ${remoteRef} ${ZERO}`;

// Added after the risk review (new tests; the approved ones are unchanged).
test("pre-push review: a trailing dot, www., any *.github.com host and the bracketed scp form are GitHub", () => {
  for (const url of ["git@github.com.:o/r.git", "https://github.com./o/r.git", "https://www.github.com/o/r.git", "[git@github.com]:o/r.git", "git@SSH.GitHub.com:o/r.git", "[git@github.com:22]:o/r.git"]) {
    assert.equal(isGitHubUrl(url), true, url);
  }
  assert.equal(isGitHubUrl("https://github.community.invalid/o/r.git"), false);
  assert.equal(isGitHubUrl("https://notgithub.com/o/r.git"), false);
});

test("pre-push review: an SSH alias resolving to GitHub counts (scp form and ssh://), an HTTPS host is never resolved", () => {
  const resolve = (host) => ({ "gh-work": "github.com", "gh-dot": "GitHub.com.", vm: "192.168.122.10" })[host] ?? host;
  assert.equal(isGitHubUrl("gh-work:o/r.git", resolve), true);
  assert.equal(isGitHubUrl("ssh://git@gh-dot/o/r.git", resolve), true);
  assert.equal(isGitHubUrl("agent@vm:/home/agent/x", resolve), false);
  assert.equal(isGitHubUrl("https://gh-work/o/r.git", resolve), false);
  assert.equal(pushRefusals("gh-work:o/r.git", line("refs/heads/main", "refs/heads/main"), resolve).length, 1);
});

test("pre-push: GitHub's URL forms are recognised, others are not", () => {
  for (const url of ["git@github.com:owner/repo.git", "git@github.com:owner/repo", "ssh://git@github.com/owner/repo.git", "https://github.com/owner/repo.git", "https://github.com/owner/repo", "https://user@github.com/owner/repo.git", "ssh://git@github.com:22/owner/repo.git", "https://GitHub.com/owner/repo", "ssh://git@ssh.github.com:443/owner/repo.git"]) {
    assert.equal(isGitHubUrl(url), true, url);
  }
  for (const url of ["factory@host:/srv/nbs/x.git", "/srv/nbs/workspaces/x/mailbox.git", "ssh://agent@192.168.122.10/home/agent/x", "https://github.com.evil.invalid/o/r.git", "https://gitlab.com/o/r.git", "git@notgithub.com:o/r.git", "https://evil.invalid/github.com/o/r.git", "/home/u/github.com/repo.git"]) {
    assert.equal(isGitHubUrl(url), false, url);
  }
});

test("pre-push: toward GitHub, main is refused (update, creation, deletion, from another local ref)", () => {
  const url = "git@github.com:owner/repo.git";
  for (const input of [line("refs/heads/main", "refs/heads/main"), line("refs/heads/fix/x", "refs/heads/main"), line("(delete)", "refs/heads/main", ZERO)]) {
    const refusals = pushRefusals(url, input);
    assert.equal(refusals.length, 1, input);
    assert.match(refusals[0], /refs\/heads\/main.*merged PR/, input);
  }
});

test("pre-push: toward GitHub, other branches and tags pass", () => {
  assert.deepEqual(pushRefusals("https://github.com/owner/repo.git", [line("refs/heads/feat/a", "refs/heads/feat/a"), line("refs/tags/v1", "refs/tags/v1")].join("\n")), []);
});

test("pre-push: toward GitHub, only the remote ref refs/heads/main is refused (no near miss)", () => {
  const url = "git@github.com:o/r.git";
  for (const remoteRef of ["refs/heads/main2", "refs/heads/mainline", "refs/heads/feat/main", "refs/tags/main"]) {
    assert.deepEqual(pushRefusals(url, line("refs/heads/feat/x", remoteRef)), [], remoteRef);
  }
  assert.deepEqual(pushRefusals(url, line("refs/heads/main", "refs/heads/feat/x")), [], "the rule is about the remote ref");
});

test("pre-push: toward another remote, main passes", () => {
  assert.deepEqual(pushRefusals("ssh://agent@192.168.122.10/home/agent/nobody-and-sons", line("refs/heads/main", "refs/heads/main")), []);
});

test("pre-push: a push of several refs names each refused one; an empty input refuses nothing", () => {
  const input = [line("refs/heads/feat/a", "refs/heads/feat/a"), line("refs/heads/main", "refs/heads/main"), ""].join("\n");
  assert.equal(pushRefusals("git@github.com:o/r.git", input).length, 1);
  assert.deepEqual(pushRefusals("git@github.com:o/r.git", ""), []);
});

test("pre-push: a line that can't be read refuses the push toward GitHub (never a silent pass)", () => {
  assert.match(pushRefusals("git@github.com:o/r.git", "garbage")[0], /can't read/);
  assert.match(pushRefusals("git@github.com:o/r.git", `refs/heads/main ${SHA} refs/heads/main`)[0], /can't read/, "three fields");
  assert.deepEqual(pushRefusals("/srv/x.git", "garbage"), [], "toward another remote, nothing is refused");
});
