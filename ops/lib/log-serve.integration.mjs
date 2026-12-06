// HRLY-R9, HRLY-D7: the VM's nbs-log-serve, run for real with /bin/sh and rsync in a scratch home: what it serves and
// what it refuses. No VM and no SSH: a stand-in for ssh runs the wrapper as sshd's forced command would, with
// SSH_ORIGINAL_COMMAND set to what the client asked.
// Prerequisite: sh and rsync (3.2 or later) on this machine. Writes only in a temporary folder.
// Run: node --test ops/lib/log-serve.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOG_SERVE_CHECK_ANSWER, LOG_SOURCES, logServeScript } from "./log-serve.mjs";
import { pullSources, rsyncArgs } from "./pull-logs-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-log-serve-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const wrapper = join(scratch, "log-serve");
writeFileSync(wrapper, logServeScript(), { mode: 0o755 });

// The VM's home: the three folders, and what must never leave it.
const makeHome = (name) => {
  const home = join(scratch, name);
  const files = {
    ".agent-workflow/logs/nobody/2026-12-06_main.md": "log line\n",
    ".claude/projects/-home-agent-shop/session.jsonl": "{}\n",
    ".claude/.credentials.json": "SECRET-LOGIN\n",
    ".ssh/nbs_push": "SECRET-PUSH-KEY\n",
    "director/shop/progress.md": "progress\n",
    "director/other/progress.md": "another project\n",
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(home, path, ".."), { recursive: true });
    writeFileSync(join(home, path), content);
  }
  return home;
};
const home = makeHome("home");

// Stands in for ssh: drops the options and the host, then runs the wrapper as sshd's forced command does.
const fakeSsh = join(scratch, "fake-ssh");
writeFileSync(
  fakeSsh,
  [
    "#!/bin/sh",
    'while [ $# -gt 0 ]; do case "$1" in -l|-o|-i) shift 2 ;; -*) shift ;; *) break ;; esac; done',
    "shift",
    'SSH_ORIGINAL_COMMAND="$*" HOME="$FAKE_HOME" exec /bin/sh "$WRAPPER" shop',
    "",
  ].join("\n"),
);
chmodSync(fakeSsh, 0o755);

const serve = (command, homeDir = home) =>
  spawnSync("/bin/sh", [wrapper, "shop"], { cwd: "/", encoding: "utf8", env: { PATH: process.env.PATH, HOME: homeDir, ...(command === null ? {} : { SSH_ORIGINAL_COMMAND: command }) } });

const pull = (args, homeDir = home) => spawnSync("rsync", args, { encoding: "utf8", env: { PATH: process.env.PATH, FAKE_HOME: homeDir, WRAPPER: wrapper } });

// The copy's own rsync arguments (pull-vm-logs today, the hourly copy after it), with the stand-in for ssh.
const copyArgs = (source, dest) => {
  mkdirSync(join(dest, source.to, ".."), { recursive: true }); // as pull-vm-logs does before its rsync
  const args = rsyncArgs({ address: "192.0.2.1", knownHostsFile: "/dev/null", source, dest, stamp: "20261206T000000Z" });
  const rsh = args.indexOf("--rsh");
  return [...args.slice(0, rsh), "--rsh", fakeSsh, ...args.slice(rsh + 2)];
};

test("HRLY-D7: check answers the rotation's test login", () => {
  const result = serve("check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), LOG_SERVE_CHECK_ANSWER);
});

test("HRLY-R9: the copy's own rsync brings back the three folders, and nothing else", () => {
  const dest = join(scratch, "archive");
  for (const source of pullSources("shop")) {
    const result = pull(copyArgs(source, dest));
    assert.equal(result.status, 0, `${source.from}: ${result.stderr}`);
  }
  assert.equal(readFileSync(join(dest, "vm-logs/agent-workflow/nobody/2026-12-06_main.md"), "utf8"), "log line\n");
  assert.equal(readFileSync(join(dest, "vm-logs/claude/-home-agent-shop/session.jsonl"), "utf8"), "{}\n");
  assert.equal(readFileSync(join(dest, "state/progress.md"), "utf8"), "progress\n");
  assert.deepEqual(pullSources("shop").map((source) => source.from), LOG_SOURCES("shop"));
  assert.ok(existsSync(join(home, ".agent-workflow/logs/nobody/2026-12-06_main.md")), "nothing deleted in the VM");
});

const REFUSED = [
  ["no command (an interactive login)", null],
  ["an empty command", ""],
  ["a shell", "sh"],
  ["cat of the Claude login", "cat .claude/.credentials.json"],
  ["the receiving side (would write into the VM)", "rsync --server -re.iLsfxCIvu . .agent-workflow/logs/"],
  ["a parent folder", "rsync --server --sender -re.iLsfxCIvu . .claude/"],
  ["the home folder", "rsync --server --sender -re.iLsfxCIvu . ."],
  ["a path climbing out", "rsync --server --sender -re.iLsfxCIvu . .claude/projects/../.credentials.json"],
  ["an absolute path", "rsync --server --sender -re.iLsfxCIvu . /home/agent/.claude/projects/"],
  ["another project's director folder", "rsync --server --sender -re.iLsfxCIvu . director/other/"],
  ["the push key next to an allowed folder", "rsync --server --sender -re.iLsfxCIvu . .agent-workflow/logs/ .ssh/"],
  ["a folder without its trailing slash", "rsync --server --sender -re.iLsfxCIvu . .claude/projects"],
  ["no folder at all", "rsync --server --sender -re.iLsfxCIvu ."],
  ["-L (follows links)", "rsync --server --sender -Lre.iLsfxCIvu . .claude/projects/"],
  ["-k (follows folder links)", "rsync --server --sender -kre.iLsfxCIvu . .claude/projects/"],
  ["-s (paths outside the command line)", "rsync --server --sender -sre.iLsfxCIvu . .claude/projects/"],
  ["--copy-unsafe-links", "rsync --server --sender -re.iLsfxCIvu --copy-unsafe-links . .claude/projects/"],
  ["--remove-source-files (deletes in the VM)", "rsync --server --sender -re.iLsfxCIvu --remove-source-files . .claude/projects/"],
  ["--files-from", "rsync --server --sender -re.iLsfxCIvu --files-from x . .claude/projects/"],
  ["a command after it", "rsync --server --sender -re.iLsfxCIvu . .claude/projects/; cat .claude/.credentials.json"],
  ["a substitution", "rsync --server --sender -re.iLsfxCIvu . $(cat .claude/.credentials.json)"],
  ["backquotes", "rsync --server --sender -re.iLsfxCIvu . `id`"],
  ["a second line", "check\ncat .claude/.credentials.json"],
  ["a glob", "rsync --server --sender -re.iLsfxCIvu . .claude/*"],
  ["check with an argument", "check now"],
  ["--copy-links", "rsync --server --sender -re.iLsfxCIvu --copy-links . .claude/projects/"],
  ["--copy-dirlinks", "rsync --server --sender -re.iLsfxCIvu --copy-dirlinks . .claude/projects/"],
  ["--secluded-args", "rsync --server --sender -re.iLsfxCIvu --secluded-args . .claude/projects/"],
  ["--protect-args", "rsync --server --sender -re.iLsfxCIvu --protect-args . .claude/projects/"],
  ["a separate -L after the flags", "rsync --server --sender -re.iLsfxCIvu -L . .claude/projects/"],
  ["an option after the dot", "rsync --server --sender -re.iLsfxCIvu . -L .claude/projects/"],
];

for (const [what, command] of REFUSED) {
  test(`HRLY-D7: refuses ${what}`, () => {
    const result = serve(command);
    assert.notEqual(result.status, 0, `${JSON.stringify(command)} was served`);
    assert.equal(result.stdout, "", "nothing on stdout");
    assert.doesNotMatch(result.stderr, /SECRET/);
  });
}

test("HRLY-R9: a folder that doesn't exist yet (no director run so far) is served as nothing, not refused", () => {
  const bare = makeHome("bare");
  rmSync(join(bare, "director"), { recursive: true });
  const dest = join(scratch, "from-bare");
  const result = pull(copyArgs(pullSources("shop")[2], dest), bare);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dest, "state/progress.md")), false);
});

test("HRLY-D7: a served folder that is a link (to the Claude login's folder) is refused", () => {
  const linked = makeHome("linked");
  rmSync(join(linked, ".claude/projects"), { recursive: true });
  symlinkSync(join(linked, ".claude"), join(linked, ".claude/projects"));
  const result = serve("rsync --server --sender -re.iLsfxCIvu . .claude/projects/", linked);
  assert.notEqual(result.status, 0);
  const dest = join(scratch, "from-linked");
  const copy = pull(copyArgs(pullSources("shop")[1], dest), linked);
  assert.notEqual(copy.status, 0);
  assert.equal(existsSync(join(dest, "vm-logs/claude/.credentials.json")), false);
});

test("HRLY-D7: a client asking to follow links (-L) gets nothing", () => {
  const dest = join(scratch, "with-L");
  const result = pull(["-rL", "--rsh", fakeSsh, "agent@192.0.2.1:.claude/projects/", `${dest}/`]);
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(dest, "-home-agent-shop")), false);
});
