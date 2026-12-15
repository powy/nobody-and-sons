// Integration (FLW-S5: FLW-R7): nbs correct's dry run, on a scratch file: nothing read from an editor or standard
// input, nothing written, the VM never contacted (no virsh, no ssh: the project names no VM that exists).
// Prerequisite: none. Run: node --test ops/lib/correct-io.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRemark, runCorrect } from "./correct-io.mjs";
import { NAME_TAKEN, writeCorrectionScript } from "./correct-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-correct-io-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const dryRun = (file) => {
  const said = [];
  const complained = [];
  const status = runCorrect({}, { name: "shop" }, "login", file, {
    dryRun: true,
    clock: () => new Date("2026-12-15T10:02:03Z"),
    stdinIsTerminal: true,
    environment: { EDITOR: "false" },
    say: (line) => said.push(line),
    complain: (line) => complained.push(line),
  });
  return { status, said, complained };
};

test("FLW-R7: the dry run with --file reads the file, checks it, and says what it would write", () => {
  const file = join(scratch, "remark.md");
  writeFileSync(file, "Rename the button.\n");
  assert.deepEqual(dryRun(file), { status: 0, said: ["(dry run) would write corrections/20261215T100203Z-login.md for login in nbs-shop (19 bytes)"], complained: [] });
});

test("FLW-R7: the dry run refuses an empty file, and a file that can't be read, with exit 1", () => {
  const empty = join(scratch, "empty.md");
  writeFileSync(empty, "\n");
  const refused = dryRun(empty);
  assert.equal(refused.status, 1);
  assert.match(refused.complained[0], /^nbs correct: the remark is empty.*: nothing written$/);
  const missing = dryRun(join(scratch, "missing.md"));
  assert.equal(missing.status, 1);
  assert.match(missing.complained[0], /^nbs correct: the remark could not be read: .*: nothing written$/);
});

test("FLW-R7: the dry run without --file opens no editor and reads no standard input", () => {
  const { status, said } = dryRun(null);
  assert.equal(status, 0);
  assert.match(said[0], /^\(dry run\) would read the remark from standard input or an editor, then write corrections\/20261215T100203Z-login\.md for login in nbs-shop$/);
});

// As nbs.mjs reads it: isatty(0), then readRemark, in a process of its own whose standard input is a pipe.
const harness = join(scratch, "read-remark.mjs");
writeFileSync(harness, `import { isatty } from "node:tty";\nimport { readRemark } from ${JSON.stringify(join(dirname(fileURLToPath(import.meta.url)), "correct-io.mjs"))};\nconst read = readRemark(null, { stdinIsTerminal: isatty(0), environment: {} });\nprocess.stdout.write(read.error ? "error: " + read.error : read.bytes.toString("utf8"));\n`);

test("FLW-R7, review FLW-F1: a remark piped by a slow writer is read whole (never EAGAIN)", () => {
  const run = spawnSync("sh", ["-c", `(sleep 0.3; printf 'first\\n'; sleep 0.2; printf 'second\\n') | "${process.execPath}" "${harness}"`], { encoding: "utf8" });
  assert.equal(run.stdout, "first\nsecond\n", run.stderr);
});

test("FLW-R7: the remark from an editor ($VISUAL before $EDITOR) in a temporary file, kept for the caller; an editor that fails gives none", () => {
  const read = readRemark(null, { stdinIsTerminal: true, environment: { VISUAL: `sh -c 'printf "from the editor\\n" > "$1"' sh`, EDITOR: "false" } });
  assert.equal(read.bytes.toString("utf8"), "from the editor\n");
  assert.equal(readFileSync(read.file, "utf8"), "from the editor\n", "kept until written");
  rmSync(dirname(read.file), { recursive: true, force: true });
  const failed = readRemark(null, { stdinIsTerminal: true, environment: { EDITOR: "false" } });
  assert.match(failed.error, /the editor \(false\) exited with a failure/);
  assert.equal(failed.file, undefined);
});

test("FLW-R7: a --file that can't be read says why", () => {
  const missing = readRemark(join(scratch, "nowhere.md"), { stdinIsTerminal: true, environment: {} });
  assert.match(missing.error, /could not be read: .*ENOENT/);
  assert.equal(existsSync(join(scratch, "nowhere.md")), false);
});

test("FLW-D19 (review): dotfiles that set -e or noclobber and define ln, cat or umask change nothing: a name taken is still said, no dot file left", () => {
  const home = mkdtempSync(join(scratch, "home-"));
  writeFileSync(join(home, ".bash_profile"), "set -e\nset -o noclobber\numask() { echo hijacked; }\nln() { echo hijacked; return 0; }\ncat() { echo hijacked; }\nalias mkdir='echo hijacked'\n");
  const folder = join(home, "director", "shop");
  const bash = (script) => spawnSync("bash", ["-lic", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
  const mkdirs = spawnSync("mkdir", ["-p", join(folder, "tasks")]);
  assert.equal(mkdirs.status, 0);
  writeFileSync(join(folder, "tasks", "login.json"), '{"id":"login"}');
  const write = () => bash(writeCorrectionScript("shop", { id: "login", name: "20261215T100203Z-login.md", bytes: Buffer.from("x\n") }, folder));
  const first = write();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /\{"id":"login"\}/);
  assert.doesNotMatch(first.stdout, /hijacked/);
  assert.equal(statSync(join(folder, "corrections", "20261215T100203Z-login.md")).mode & 0o777, 0o600, "umask 077 kept");
  assert.equal(write().status, NAME_TAKEN);
  assert.deepEqual(readdirSync(join(folder, "corrections")), ["20261215T100203Z-login.md"]);
});

test("FLW-R7 (review): the script is never made for an id or a name that isn't one", () => {
  assert.throws(() => writeCorrectionScript("shop", { id: "a;rm -rf x", name: "20261215T100203Z-a.md", bytes: Buffer.from("x") }));
  assert.throws(() => writeCorrectionScript("shop", { id: "login", name: "../x.md", bytes: Buffer.from("x") }));
  assert.throws(() => writeCorrectionScript("shop", { id: "login", name: "20261215T100203Z-other.md", bytes: Buffer.from("x") }));
});
