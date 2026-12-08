// Integration test of the apply side (ops/lib/host.mjs) for the actions that need no root, in a scratch folder.
// Prerequisites: tar and xz on the PATH, and network access to nodejs.org (one ~30 MB download).
// The account actions (useradd, usermod, runuser) and chown to other users need root: they are
// checked by the first real run, after reading its --dry-run (spec test plan).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { engineDigest } from "./engine.mjs";
import { applyAction, applyPlan, observeLink, observePath, readAccounts } from "./host.mjs";

let scratch;
const me = userInfo().username;
const myGroup = readAccounts().groupName(userInfo().gid);
const mine = (path, kind, mode, extra = {}) => ({ path, kind, owner: me, group: myGroup, mode, ...extra });

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-host-"));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test("HOST-R5: createDir sets the exact mode, whatever the umask", async () => {
  const path = join(scratch, "root");
  await applyAction({ type: "createDir", ...mine(path, "dir", 0o750) });
  assert.deepEqual(observePath(path, readAccounts()), { exists: true, kind: "dir", owner: me, group: myGroup, mode: 0o750 });
});

test("HOST-R6: createFile never overwrites an existing file", async () => {
  const path = join(scratch, "authorized_keys");
  writeFileSync(path, "existing key\n");
  await assert.rejects(applyAction({ type: "createFile", ...mine(path, "file", 0o600, { content: "" }) }), /EEXIST/);
  assert.equal(readFileSync(path, "utf8"), "existing key\n");
});

test("HOST-R6: fixOwnerMode changes the mode in place", async () => {
  const path = join(scratch, "loose");
  writeFileSync(path, "x", { mode: 0o666 });
  await applyAction({ type: "fixOwnerMode", ...mine(path, "file", 0o640) });
  assert.equal(observePath(path, readAccounts()).mode, 0o640);
  assert.equal(readFileSync(path, "utf8"), "x");
});

test("HOST-R9: replaceFile swaps the content and sets owner and mode", async () => {
  const path = join(scratch, "pre-receive");
  writeFileSync(path, "old");
  await applyAction({ type: "replaceFile", ...mine(path, "file", 0o755, { content: "new" }) });
  assert.equal(readFileSync(path, "utf8"), "new");
  assert.equal(observePath(path, readAccounts()).mode, 0o755);
});

test("HOST-R4: appendLine adds a line, with a newline before it when the file lacks one", async () => {
  const path = join(scratch, "shells");
  writeFileSync(path, "/bin/sh");
  await applyAction({ type: "appendLine", path, line: "/usr/bin/git-shell" });
  assert.equal(readFileSync(path, "utf8"), "/bin/sh\n/usr/bin/git-shell\n");
});

test("HOST-R13: pointLink creates then switches the link", async () => {
  const link = join(scratch, "node");
  await applyAction({ type: "pointLink", link, target: "node-v1" });
  await applyAction({ type: "pointLink", link, target: "node-v2" });
  assert.equal(readlinkSync(link), "node-v2");
  assert.deepEqual(observeLink(link), { exists: true, isSymlink: true, target: "node-v2" });
});

test("HOST-R13: installNode refuses a release whose checksum does not match, leaving nothing behind", async () => {
  const base = join(scratch, "opt-bad");
  await applyAction({ type: "createDir", ...mine(base, "dir", 0o755) });
  const action = { type: "installNode", version: "24.23.0", platform: "linux-x64", sha256: "0".repeat(64), base, target: join(base, "node-v24.23.0-linux-x64") };
  await assert.rejects(applyAction(action), /checksum mismatch/);
  assert.deepEqual(execFileSync("ls", ["-A", base], { encoding: "utf8" }), "");
});

test("HOST-R13: installNode downloads, checks and unpacks the pinned release", async () => {
  const config = JSON.parse(readFileSync(new URL("../../config/defaults.json", import.meta.url), "utf8"));
  const base = join(scratch, "opt");
  const target = join(base, `node-v${config.node.version}-linux-x64`);
  await applyAction({ type: "createDir", ...mine(base, "dir", 0o755) });
  await applyAction({ type: "installNode", version: config.node.version, platform: "linux-x64", sha256: config.node.sha256["linux-x64"], base, target });
  assert.equal(execFileSync(join(target, "bin", "node"), ["--version"], { encoding: "utf8" }).trim(), `v${config.node.version}`);
  assert.deepEqual(execFileSync("ls", ["-A", base], { encoding: "utf8" }).trim(), `node-v${config.node.version}-linux-x64`);
  assert.equal(lstatSync(target).uid, userInfo().uid);
});

test("HOST-R6: applyPlan stops at the first failure and reports it", async () => {
  const path = join(scratch, "exists");
  writeFileSync(path, "");
  const ok = await applyPlan([{ type: "createFile", ...mine(path, "file", 0o600, { content: "" }) }, { type: "createDir", ...mine(join(scratch, "never"), "dir", 0o700) }]);
  assert.equal(ok, false);
  assert.deepEqual(observePath(join(scratch, "never"), readAccounts()), { exists: false });
});

test("HOST-F4: fixOwnerMode refuses to follow a symlink planted in place of a managed path", async () => {
  const target = join(scratch, "precious");
  const planted = join(scratch, "planted");
  writeFileSync(target, "x", { mode: 0o600 });
  symlinkSync(target, planted);
  await assert.rejects(applyAction({ type: "fixOwnerMode", ...mine(planted, "file", 0o644) }), /ELOOP/);
  assert.equal(observePath(target, readAccounts()).mode, 0o600);
});

test("HOST-F4, VM-R4: appendLine refuses to follow a symlink planted in place of authorized_keys", async () => {
  const target = join(scratch, "other-keys");
  const planted = join(scratch, "planted-keys");
  writeFileSync(target, "kept\n", { mode: 0o600 });
  symlinkSync(target, planted);
  await assert.rejects(applyAction({ type: "appendLine", path: planted, line: "restrict,command=\"git-gate shop /srv/nbs\" ssh-ed25519 AAAA" }), /ELOOP/);
  assert.equal(readFileSync(target, "utf8"), "kept\n");
});

// HRLY-D4: a scratch checkout and the action install-host would plan for it.
const engineCase = (name, files) => {
  const source = join(scratch, `${name}-checkout`);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(source, path, ".."), { recursive: true });
    writeFileSync(join(source, path), content);
  }
  const target = join(scratch, `${name}-engine`);
  const list = Object.keys(files).sort();
  const digest = engineDigest(list.map((path) => ({ path, content: files[path] })));
  return { source, target, action: { type: "installEngine", source, target, staging: `${target}.nbs-new`, files: list, digest, dirMode: 0o755, fileMode: 0o644 } };
};

test("HRLY-D4: installEngine copies through a staging folder, clears its leftover, sets 755/644 whatever the umask", async () => {
  const { target, action } = engineCase("copy", { "ops/hourly.mjs": "pass", "ops/lib/a.mjs": "a", "config/defaults.json": "{}" });
  mkdirSync(action.staging);
  writeFileSync(join(action.staging, "leftover"), "half");
  const umask = process.umask(0o077);
  try {
    await applyAction(action);
  } finally {
    process.umask(umask);
  }
  assert.ok(!existsSync(action.staging));
  assert.ok(!existsSync(join(target, "leftover")));
  assert.equal(readFileSync(join(target, "ops", "lib", "a.mjs"), "utf8"), "a");
  for (const folder of ["", "ops", "ops/lib", "config"]) assert.equal(statSync(join(target, folder)).mode & 0o777, 0o755, folder);
  for (const file of ["ops/hourly.mjs", "ops/lib/a.mjs", "config/defaults.json"]) assert.equal(statSync(join(target, file)).mode & 0o777, 0o644, file);
});

test("HRLY-D4: installEngine refuses a link in the checkout, as a file or along the path, leaving no engine", async () => {
  const file = engineCase("filelink", { "ops/hourly.mjs": "pass", "ops/x.mjs": "x" });
  rmSync(join(file.source, "ops", "x.mjs"));
  symlinkSync(join(file.source, "ops", "hourly.mjs"), join(file.source, "ops", "x.mjs"));
  await assert.rejects(applyAction(file.action), /link|not a regular file|ELOOP/);
  assert.ok(!existsSync(file.target));
  const folder = engineCase("dirlink", { "ops/lib/a.mjs": "a" });
  const elsewhere = join(scratch, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "a.mjs"), "a");
  rmSync(join(folder.source, "ops", "lib"), { recursive: true });
  symlinkSync(elsewhere, join(folder.source, "ops", "lib"));
  await assert.rejects(applyAction(folder.action), /link/);
  assert.ok(!existsSync(folder.target));
});

test("HRLY-D4: installEngine refuses a checkout changed since the plan, leaving no engine", async () => {
  const { source, target, action } = engineCase("changed", { "ops/hourly.mjs": "pass" });
  writeFileSync(join(source, "ops", "hourly.mjs"), "changed");
  await assert.rejects(applyAction(action), /changed while install-host ran/);
  assert.ok(!existsSync(target));
});

test("HOST-F4, HOST-R9: replaceFile never writes through a link planted at its temporary name", async () => {
  const path = join(scratch, "hook-linked");
  const target = join(scratch, "precious-hook-target");
  writeFileSync(path, "old");
  writeFileSync(target, "precious", { mode: 0o600 });
  symlinkSync(target, `${path}.nbs-new`);
  await applyAction({ type: "replaceFile", ...mine(path, "file", 0o755, { content: "new" }) });
  assert.equal(readFileSync(target, "utf8"), "precious");
  assert.equal(observePath(target, readAccounts()).mode, 0o600);
  assert.equal(readFileSync(path, "utf8"), "new");
  assert.equal(lstatSync(path).isSymbolicLink(), false);
  assert.equal(existsSync(`${path}.nbs-new`), false);
});
