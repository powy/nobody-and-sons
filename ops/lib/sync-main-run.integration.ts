// Integration test of a whole run of the sync timer on scratch repos (FLW-R1, FLW-R14): GitHub's main compared, then
// brought, then the branches judged, whatever became of main. GitHub is stood in for by a local bare `origin`,
// ADR-0015's wrappers by calls as the current user (tests can't use sudo).
// Prerequisites: git 2.38 or later on the PATH. Run: node --test ops/lib/sync-main-run.integration.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundleBranches, takeMain } from "./bundle-wrappers-io.mjs";
import { checkoutPath, workspacePaths } from "./layout.mjs";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { runSync } from "./pr-sync-io.mjs";
import { SYNC_LOCK } from "./pr-sync-plan.mjs";
import { syncProjects } from "./sync-main-run.ts";

type Taken = { ok: boolean; stdout?: string; error?: string };

let scratch: string;
let config: { hostName: string; root: string; layout: string; libvirtPool: string; projects: { name: string }[] };
let count = 0;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8", env: cleanEnv() }).trim();
const ref = (gitDir: string, name: string): string => git(scratch, `--git-dir=${gitDir}`, "rev-parse", "--verify", "--quiet", name);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-sync-run-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "scald", projects: Array.from({ length: 20 }, (_, i) => ({ name: `p${i}` })) };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** GitHub, the mailbox and the user's checkout at one main; run() is a run of the timer, with what it said. */
const fresh = () => {
  const project = `p${count++}`;
  const paths = workspacePaths(config, project) as Record<"mailbox" | "userDrop" | "factoryDrop" | "mainBundle", string>;
  const checkout = checkoutPath(config, project) as string;
  const origin = join(scratch, `origin-${project}.git`);
  const seed = join(scratch, `seed-${project}`);
  for (const folder of [paths.userDrop, paths.factoryDrop, seed]) mkdirSync(folder, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "chore: first");
  git(scratch, "clone", "-q", "--bare", seed, origin);
  git(scratch, "clone", "-q", "--bare", seed, paths.mailbox);
  git(scratch, "clone", "-q", origin, checkout);
  let takes = 0;
  const run = ({ dryRun = false, take = () => takeMain(config, project) as Taken, bundle = () => bundleBranches(config, project) as Taken } = {}) => {
    const said: string[] = [];
    const errors: string[] = [];
    const retired: string[] = [];
    const exitCode = syncProjects(config, [project], {
      dryRun,
      take: () => ((takes += 1), take()),
      bundle,
      retire: (name: string) => (retired.push(name), { ok: true }),
      factoryGid: undefined,
      factoryUid: process.getuid?.(),
      say: (line: string) => void said.push(line),
      sayError: (line: string) => void errors.push(line),
    });
    return { exitCode, said, errors, retired };
  };
  return { project, paths, checkout, origin, seed, run, takes: () => takes };
};
type Project = ReturnType<typeof fresh>;

const commitFile = (p: Project, file: string, message: string): string => {
  writeFileSync(join(p.seed, file), `${file}\n`);
  git(p.seed, "add", ".");
  git(p.seed, "commit", "-q", "-m", message);
  return git(p.seed, "rev-parse", "HEAD");
};
/** A merge on GitHub: its main moves, the mailbox's doesn't. */
const moveGitHub = (p: Project, file: string): string => {
  git(p.seed, "checkout", "-q", "main");
  const tip = commitFile(p, file, `feat: ${file}`);
  git(p.seed, "push", "-q", p.origin, "main");
  return tip;
};
/** An open PR whose branch the director refreshed in the mailbox with the main the mailbox has. */
const refreshedPr = (p: Project): string => {
  git(p.seed, "checkout", "-q", "-b", "feat/cart", "main");
  commitFile(p, "cart.txt", "feat: cart");
  git(p.seed, "push", "-q", p.origin, "feat/cart");
  moveGitHub(p, "news.txt");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--no-edit", "-m", "Merge branch 'main' into feat/cart", "main");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  return git(p.seed, "rev-parse", "HEAD");
};
/** A mailbox main GitHub doesn't have: factory's take, fast-forward only, refuses GitHub's. */
const divergeMailbox = (p: Project): void => {
  git(p.seed, "checkout", "-q", "-b", "elsewhere", "main");
  commitFile(p, "elsewhere.txt", "feat: elsewhere");
  git(p.seed, "push", "-q", p.paths.mailbox, "elsewhere:main");
};

test("FLW-R1: a main that moved on GitHub is brought first, both commits said, and the branches are judged against it", () => {
  const p = fresh();
  const tip = refreshedPr(p);
  const before = ref(p.paths.mailbox, "refs/heads/main");
  const moved = moveGitHub(p, "later.txt");
  const result = p.run();
  assert.equal(result.exitCode, 0, result.errors.join("\n"));
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), moved);
  assert.equal(ref(join(p.checkout, ".git"), "refs/remotes/origin/main"), moved);
  assert.equal(result.said[0], `${p.project}: the mailbox's main is now GitHub's main, ${moved} (it was ${before})`);
  assert.match(result.said[1] ?? "", /feat\/cart on GitHub brought up to/);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), tip);
  assert.deepEqual(result.retired, [p.project]);
});

test("FLW-R1: a main that didn't move is only compared: nothing fetched, factory not asked, nothing said", () => {
  const p = fresh();
  assert.deepEqual(p.run(), { exitCode: 0, said: [], errors: [], retired: [p.project] });
  assert.equal(existsSync(join(p.checkout, ".git", "FETCH_HEAD")), false, "no fetch");
  assert.equal(p.takes(), 0);
});

test("FLW-R1, PRM-R3: a mailbox already at GitHub's main and a checkout behind: the checkout still gets it", () => {
  const p = fresh();
  const moved = moveGitHub(p, "later.txt");
  git(p.seed, "push", "-q", p.paths.mailbox, "main");
  assert.equal(p.run().exitCode, 0);
  assert.equal(ref(join(p.checkout, ".git"), "refs/remotes/origin/main"), moved);
  assert.equal(p.takes(), 0);
});

test("FLW-R1, FLW-R14: a mailbox main GitHub doesn't have is said once per commit, each run fails, nothing is retired", () => {
  const p = fresh();
  divergeMailbox(p);
  moveGitHub(p, "later.txt");
  const first = p.run();
  assert.equal(first.exitCode, 1);
  assert.equal(first.errors.length, 1, first.errors.join("\n"));
  assert.match(first.errors[0] ?? "", /factory's take of main/);
  assert.deepEqual(first.retired, [], "a mailbox main GitHub lacks never decides a deletion");
  const again = p.run();
  assert.deepEqual([again.exitCode, again.errors, again.said], [1, [], []], "still failing, not said again");
  moveGitHub(p, "latest.txt");
  assert.equal(p.run().errors.length, 1, "GitHub's main moved: said again");
});

test("FLW-R14: a main that can't be brought doesn't hold the branches: a refresh with a main GitHub has is pushed", () => {
  const p = fresh();
  const tip = refreshedPr(p);
  const before = ref(p.paths.mailbox, "refs/heads/main");
  moveGitHub(p, "later.txt");
  const result = p.run({ take: () => ({ ok: false, error: "sudo: a password is required" }) });
  assert.equal(result.exitCode, 1);
  assert.match(result.errors.join("\n"), /a password is required/);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), tip);
  assert.deepEqual(result.retired, []);
});

test("FLW-R14: while main can't be brought, a failure of the branches' own is still said at each run", () => {
  const p = fresh();
  refreshedPr(p);
  divergeMailbox(p);
  moveGitHub(p, "later.txt");
  const bundle = () => ({ ok: false, error: "the bundle can't be made" });
  assert.match(p.run({ bundle }).errors.join("\n"), /factory's take of main[^]*open PRs not followed: .*the bundle can't be made/);
  const again = p.run({ bundle });
  assert.equal(again.exitCode, 1);
  assert.equal(again.errors.length, 1, again.errors.join("\n"));
  assert.match(again.errors[0] ?? "", /open PRs not followed: .*the bundle can't be made/);
});

test("FLW-R14: main in sync, but the URL pushed to not reached: said at each run, never taken for main's failure", () => {
  const p = fresh();
  git(p.checkout, "config", "remote.origin.pushurl", join(scratch, "nowhere.git"));
  for (const run of [p.run(), p.run()]) {
    assert.equal(run.exitCode, 1);
    assert.equal(run.errors.length, 1, run.errors.join("\n"));
    assert.match(run.errors[0] ?? "", /open PRs not followed: git ls-remote/);
  }
});

test("FLW-R14: main held for another reason, and the URL pushed to not reached: the second is said at each run", () => {
  const p = fresh();
  moveGitHub(p, "later.txt");
  git(p.checkout, "config", "remote.origin.pushurl", join(scratch, "nowhere.git"));
  const take = () => ({ ok: false, error: "sudo: a password is required" });
  assert.match(p.run({ take }).errors.join("\n"), /a password is required[^]*open PRs not followed: git ls-remote/);
  const again = p.run({ take });
  assert.equal(again.exitCode, 1);
  assert.equal(again.errors.length, 1, again.errors.join("\n"));
  assert.match(again.errors[0] ?? "", /open PRs not followed: git ls-remote/);
});

test("FLW-R14: main held, a branch merged on GitHub and refreshed later in the mailbox: merged, so nothing is pushed", () => {
  const p = fresh();
  const refreshed = refreshedPr(p);
  const sent = git(p.seed, "rev-parse", `${refreshed}^1`);
  git(p.seed, "checkout", "-q", "main");
  git(p.seed, "merge", "-q", "--no-ff", "-m", "Merge pull request #1 from me/feat/cart", sent);
  git(p.seed, "push", "-q", p.origin, "main");
  const result = p.run({ take: () => ({ ok: false, error: "sudo: a password is required" }) });
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
  assert.deepEqual(result.said, []);
  assert.equal(result.errors.length, 1, result.errors.join("\n"));
  assert.match(result.errors[0] ?? "", /a password is required/);
});

test("FLW-R14, FLW-D15: a refresh with a mailbox main GitHub doesn't have is held, never pushed", () => {
  const p = fresh();
  git(p.seed, "checkout", "-q", "-b", "feat/cart", "main");
  const sent = commitFile(p, "cart.txt", "feat: cart");
  git(p.seed, "push", "-q", p.origin, "feat/cart");
  divergeMailbox(p);
  git(p.seed, "checkout", "-q", "feat/cart");
  git(p.seed, "merge", "-q", "--no-edit", "-m", "Merge branch 'main' into feat/cart", "elsewhere");
  git(p.seed, "push", "-q", p.paths.mailbox, "feat/cart");
  moveGitHub(p, "later.txt");
  const result = p.run();
  assert.match(result.said.join("\n"), /feat\/cart not brought up to date/);
  assert.equal(ref(p.origin, "refs/heads/feat/cart"), sent);
});

test("FLW-R1: GitHub not reached is said once, the run fails each time; reached again, main comes; lost again, said again", () => {
  const p = fresh();
  const away = () => renameSync(p.origin, `${p.origin}.away`);
  away();
  const first = p.run();
  assert.equal(first.exitCode, 1);
  assert.equal(first.errors.length, 1, first.errors.join("\n"));
  assert.match(first.errors[0] ?? "", /GitHub's main can't be fetched/);
  const again = p.run();
  assert.deepEqual([again.exitCode, again.errors, again.said], [1, [], []], "the branches' part repeats nothing either");
  renameSync(`${p.origin}.away`, p.origin);
  const moved = moveGitHub(p, "later.txt");
  assert.equal(p.run().exitCode, 0);
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), moved);
  away();
  assert.match(p.run().errors[0] ?? "", /GitHub's main can't be fetched/);
});

test("FLW-R1: the dry run says the main it would bring and the mailbox's, and changes nothing", () => {
  const p = fresh();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  assert.match(p.run({ dryRun: true }).said.join("\n"), new RegExp(`already GitHub's main, ${before}`));
  const moved = moveGitHub(p, "later.txt");
  const dry = p.run({ dryRun: true });
  assert.equal(dry.exitCode, 0);
  assert.ok(dry.said.includes(`(dry run) ${p.project}: would bring GitHub's main ${moved} to the mailbox (its main is ${before})`), dry.said.join("\n"));
  assert.equal(ref(p.paths.mailbox, "refs/heads/main"), before);
  assert.equal(ref(join(p.checkout, ".git"), "refs/remotes/origin/main"), before);
  assert.equal(existsSync(p.paths.mainBundle), false);
  assert.equal(p.takes(), 0);
});

test("FLW-R1: a dry run says a failure each time and never counts as having said it", () => {
  const p = fresh();
  renameSync(p.origin, `${p.origin}.away`);
  for (const run of [p.run({ dryRun: true }), p.run({ dryRun: true }), p.run(), p.run({ dryRun: true })]) {
    assert.equal(run.exitCode, 1);
    assert.match(run.errors[0] ?? "", /GitHub's main can't be fetched/);
  }
});

test("FLW-R1: a project whose sync's lock is held is skipped, said, and doesn't fail the run", () => {
  const p = fresh();
  moveGitHub(p, "later.txt");
  const lock = join(p.paths.userDrop, SYNC_LOCK);
  assert.equal(takeLock(lock, "a test's sync", new Date()).ok, true);
  try {
    const result = p.run();
    assert.deepEqual([result.exitCode, result.errors, result.retired], [0, [], []]);
    assert.match(result.said.join("\n"), /skipped, another sync/);
  } finally {
    releaseLock(lock);
  }
});

test("FLW-R1: a run that finds the lock held doesn't forget what was said of main", () => {
  const p = fresh();
  divergeMailbox(p);
  moveGitHub(p, "later.txt");
  assert.equal(p.run().errors.length, 1);
  const lock = join(p.paths.userDrop, SYNC_LOCK);
  assert.equal(takeLock(lock, "a test's sync", new Date()).ok, true);
  try {
    assert.equal(p.run().exitCode, 0);
  } finally {
    releaseLock(lock);
  }
  assert.deepEqual(p.run().errors, []);
});

test("FLW-R1: nothing in a run asks on a terminal: every call to GitHub has git's prompts off", () => {
  const p = fresh();
  const calls = join(scratch, `prompts-${p.project}`);
  const fakeSsh = join(scratch, `fake-ssh-${p.project}`);
  writeFileSync(fakeSsh, `#!/bin/sh\necho "prompt=$GIT_TERMINAL_PROMPT" >> ${calls}\nexit 1\n`);
  chmodSync(fakeSsh, 0o755);
  git(p.checkout, "remote", "set-url", "origin", "ssh://example.invalid/me/repo.git");
  git(p.checkout, "config", "core.sshCommand", fakeSsh);
  assert.equal(p.run().exitCode, 1);
  assert.equal(p.run({ dryRun: true }).exitCode, 1);
  const prompts = readFileSync(calls, "utf8").trim().split("\n");
  assert.deepEqual([...new Set(prompts)], ["prompt=0"]);
});

test("PRM-R3: nbs pr --sync says the two commits too", () => {
  const p = fresh();
  const before = ref(p.paths.mailbox, "refs/heads/main");
  const moved = moveGitHub(p, "later.txt");
  const said: string[] = [];
  const result = runSync(config, p.project, { dryRun: false, take: () => takeMain(config, p.project), factoryGid: undefined, say: (line: string) => void said.push(line) });
  assert.equal(result.ok, true);
  assert.equal(said.at(-1), `the mailbox's main is now GitHub's main, ${moved} (it was ${before})`);
});
