// HRLY-R9, HRLY-D7: the VM's nbs-log-serve, run for real with /bin/sh and rsync in a scratch home: what it serves and
// what it refuses, including what a client with the stolen key could ask through rsync's own protocol (filter and
// merge rules, paths climbing out, following links, deleting). No VM and no SSH: a stand-in for ssh runs the wrapper
// as sshd's forced command would, with SSH_ORIGINAL_COMMAND set to what the client asked.
// Prerequisite: sh and rsync (3.2 or later) on this machine. Writes only in a temporary folder.
// Run: node --test ops/lib/log-serve.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAEMON_COMMAND, LOG_MODULES, LOG_SERVE_CHECK_ANSWER, logServeConfig, logServeScript } from "./log-serve.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-log-serve-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// The VM's home: the three folders, and what must never leave it.
const makeHome = (name) => {
  const home = join(scratch, name);
  const files = {
    ".agent-workflow/logs/nobody/2026-12-06_main.md": "log line\n",
    ".claude/projects/-home-agent-shop/session.jsonl": "{}\n",
    ".claude/.credentials.json": '{"token":"SECRET-LOGIN"}\n',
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

// The wrapper and its settings for one home (in the VM: one home, root-owned files in /usr/local/libexec/nbs).
const wrapperFor = (home) => {
  const config = `${home}.conf`;
  const wrapper = `${home}.log-serve`;
  writeFileSync(config, logServeConfig("shop", home));
  // ccusage's stand-in: the folder it runs in, as JSON (the real one runs in the test host's VM).
  writeFileSync(wrapper, logServeScript("shop", config, `printf '{"daily":[],"pwd":"%s"}' "$PWD"`), { mode: 0o755 });
  return wrapper;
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
  spawnSync("/bin/sh", [wrapperFor(homeDir), "shop"], { cwd: "/", encoding: "utf8", env: { PATH: process.env.PATH, HOME: homeDir, ...(command === null ? {} : { SSH_ORIGINAL_COMMAND: command }) } });

/** A real rsync client against the wrapper: `args` before the source, `agent@vm::<source>`, then the destination. */
const pull = (args, source, dest, homeDir = home) =>
  spawnSync("rsync", [...args, "--rsh", fakeSsh, `agent@192.0.2.1::${source}`, `${dest}/`], { encoding: "utf8", env: { PATH: process.env.PATH, FAKE_HOME: homeDir, WRAPPER: wrapperFor(homeDir) } });

const filesUnder = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : []);
const anySecret = (folder) => filesUnder(folder).some((path) => { try { return /SECRET/.test(readFileSync(join(folder, path), "utf8")); } catch { return false; } });

test("HRLY-D7: check answers the rotation's test login", () => {
  const result = serve("check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), LOG_SERVE_CHECK_ANSWER);
});

test("HRLY-R9: each module brings back its folder, and nothing else; nothing is deleted in the VM", () => {
  const dest = join(scratch, "archive");
  for (const { module, to } of LOG_MODULES("shop")) {
    mkdirSync(join(dest, to), { recursive: true });
    const result = pull(["-rt"], `${module}/`, join(dest, to));
    assert.equal(result.status, 0, `${module}: ${result.stderr}`);
  }
  assert.equal(readFileSync(join(dest, "vm-logs/agent-workflow/nobody/2026-12-06_main.md"), "utf8"), "log line\n");
  assert.equal(readFileSync(join(dest, "vm-logs/claude/-home-agent-shop/session.jsonl"), "utf8"), "{}\n");
  assert.equal(readFileSync(join(dest, "state/progress.md"), "utf8"), "progress\n");
  assert.equal(anySecret(dest), false);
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
  ["the sender's command line, as S6's first version served it", "rsync --server --sender -re.iLsfxCIvu . .claude/projects/"],
  ["the daemon with its own settings", "rsync --server --daemon --config=/tmp/x.conf ."],
  ["the daemon with a path after it", "rsync --server --daemon . .claude/"],
  ["the daemon without its dot", "rsync --server --daemon"],
  ["the daemon with an option before it", "rsync --server --daemon -L ."],
  ["the daemon twice", "rsync --server --daemon . rsync --server --daemon ."],
];

for (const [what, command] of REFUSED) {
  test(`HRLY-D7: refuses ${what}`, () => {
    const result = serve(command);
    assert.notEqual(result.status, 0, `${JSON.stringify(command)} was served`);
    assert.equal(result.stdout, "", "nothing on stdout");
    assert.doesNotMatch(result.stderr, /SECRET/);
  });
}

// S6-F1: what a client holding the key can ask inside rsync's protocol, after the wrapper's check.
const ATTACKS = [
  ["a dir-merge rule naming the Claude login", ["-r", `--filter=dir-merge ${join(home, ".claude/.credentials.json")}`], "claude-projects/"],
  ["a dir-merge rule naming the push key", ["-r", `--filter=dir-merge ${join(home, ".ssh/nbs_push")}`], "claude-projects/"],
  ["a relative merge rule climbing out", ["-r", "--filter=: ../.credentials.json"], "claude-projects/"],
  ["a path climbing out of the module", ["-r"], "claude-projects/../.credentials.json"],
  ["a path climbing out to the home", ["-r"], "claude-projects/../../"],
  ["a module that isn't one", ["-r"], "home/"],
  ["following links (-L)", ["-rL"], "claude-projects/"],
  ["--copy-unsafe-links", ["-r", "--copy-unsafe-links"], "claude-projects/"],
  ["--copy-dirlinks", ["-r", "--copy-dirlinks"], "claude-projects/"],
  ["--copy-devices", ["-r", "--copy-devices"], "claude-projects/"],
  ["--files-from naming the Claude login", ["-r", "--files-from=-"], "claude-projects/"],
];

for (const [what, args, source] of ATTACKS) {
  test(`HRLY-D7 (S6-F1): the client gets no secret through ${what}`, () => {
    const attacked = makeHome(`attacked-${what.replace(/[^a-z]+/gi, "-")}`);
    symlinkSync(join(attacked, ".claude/.credentials.json"), join(attacked, ".claude/projects/-home-agent-shop/link-to-login"));
    const dest = join(scratch, `stolen-${what.replace(/[^a-z]+/gi, "-")}`);
    const result = pull(args, source, dest, attacked);
    assert.equal(anySecret(dest), false, `${what}: ${filesUnder(dest).join(", ")}`);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /SECRET/);
  });
}

test("HRLY-D7 (S6-F1): the client can't delete in the VM (--remove-source-files, --delete)", () => {
  const attacked = makeHome("attacked-delete");
  for (const option of ["--remove-source-files", "--delete"]) pull(["-r", option], "agent-workflow-logs/", join(scratch, "deleted"), attacked);
  assert.ok(existsSync(join(attacked, ".agent-workflow/logs/nobody/2026-12-06_main.md")));
});

test("HRLY-R9: a folder that doesn't exist yet (no director run so far) is served as nothing, not refused", () => {
  const bare = makeHome("bare");
  rmSync(join(bare, "director"), { recursive: true });
  rmSync(join(bare, ".claude"), { recursive: true });
  for (const module of ["director/", "claude-projects/"]) {
    const dest = join(scratch, `from-bare-${module.slice(0, -1)}`);
    const result = pull(["-rt"], module, dest, bare);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(filesUnder(dest), []);
  }
});

test("HRLY-D7: a served folder that is a link, or lies under one, is refused", () => {
  const linked = makeHome("linked");
  rmSync(join(linked, ".claude/projects"), { recursive: true });
  symlinkSync(join(linked, ".claude"), join(linked, ".claude/projects"));
  assert.notEqual(serve(DAEMON_COMMAND, linked).status, 0);
  const dest = join(scratch, "from-linked");
  assert.notEqual(pull(["-r"], "claude-projects/", dest, linked).status, 0);
  assert.equal(anySecret(dest), false);
  const under = makeHome("linked-parent");
  rmSync(join(under, "director"), { recursive: true });
  symlinkSync(join(under, ".claude"), join(under, "director"));
  assert.notEqual(serve(DAEMON_COMMAND, under).status, 0);
});

test("HRLY-D7 (S6-F1): the server never reads a file outside its module as filter rules", () => {
  // The "login" holds a valid rule: had the server read it, session.jsonl would be left out of the copy.
  const probed = makeHome("rules-probe");
  writeFileSync(join(probed, ".claude/.credentials.json"), "- *.jsonl\n");
  // Only per-folder merge rules (dir-merge, ":") are read by the sender, the VM; a "." merge is read by the client itself.
  for (const [name, rule] of [["absolute", `dir-merge ${join(probed, ".claude/.credentials.json")}`], ["relative", ": ../.credentials.json"]]) {
    const dest = join(scratch, `rules-probe-${name}`);
    const result = pull(["-r", `--filter=${rule}`], "claude-projects/", dest, probed);
    assert.ok(result.status !== 0 || existsSync(join(dest, "-home-agent-shop/session.jsonl")), `${rule}: the server applied rules read from the login`);
  }
});

test("HRLY-R7: usage runs the usage command, in the home folder, nothing appended", () => {
  const result = serve("usage");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { daily: [], pwd: home });
  for (const command of ["usage --since 2020", "usage; cat .claude/.credentials.json", "usage\nid"]) assert.notEqual(serve(command).status, 0, command);
});
