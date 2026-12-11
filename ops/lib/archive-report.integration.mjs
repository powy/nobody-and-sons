// Integration test of the archive report (spec docs/specs/LOGS-log-retrieval.md, LOGS-R11, LOGS-S1): the script run
// on a scratch archive built in a temporary folder, with history folders, copies that are and are not byte prefixes of
// a later copy, and links inside history/ that must be neither followed nor counted.
// Prerequisite: none (a scratch folder under the system's temporary folder, removed at the end). Changes nothing
// outside it. Run: node --test ops/lib/archive-report.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../archive-report.mjs", import.meta.url));
const S1 = "20261201T100000Z";
const S2 = "20261201T110000Z";

let scratch;
let archive;

const write = (path, content) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
};
const report = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Every entry under a folder, never through a link: path, type, size, mode and modification time. Walked by hand:
// readdirSync's recursive option goes into links to folders.
const snapshot = (folder, prefix = "") =>
  readdirSync(join(folder, prefix))
    .sort()
    .flatMap((entry) => {
      const name = join(prefix, entry);
      const stats = lstatSync(join(folder, name));
      const type = stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "folder" : stats.isFile() ? "file" : "other";
      const own = { name, type, size: stats.size, mode: stats.mode, mtimeMs: stats.mtimeMs };
      return type === "folder" ? [own, ...snapshot(folder, name)] : [own];
    });

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-archive-report-"));
  archive = join(scratch, "archive", "shop");
  const history = (stamp, path) => join(archive, "history", stamp, path);

  // A growing transcript: v1 a prefix of v2, v2 a prefix of the current copy.
  write(history(S1, "vm-logs/claude/p/s.jsonl"), "A".repeat(100));
  write(history(S2, "vm-logs/claude/p/s.jsonl"), "A".repeat(100) + "B".repeat(100));
  write(join(archive, "vm-logs/claude/p/s.jsonl"), "A".repeat(100) + "B".repeat(100) + "C".repeat(100));
  // The same path in another module: its bytes would start the transcript above, but it is another file, rewritten.
  write(history(S1, "vm-logs/agent-workflow/p/s.jsonl"), "A".repeat(100));
  write(join(archive, "vm-logs/agent-workflow/p/s.jsonl"), "Q".repeat(120));
  // A state file rewritten with the same length: only its bytes tell.
  write(history(S1, "state/progress.md"), "x".repeat(50));
  write(join(archive, "state/progress.md"), "y".repeat(50));
  // A state file with no later copy at all.
  write(history(S2, "state/roadmap.md"), "r".repeat(50));
  // x: rewritten in S2, then back to growing from S1's bytes: S1 is redundant through the current copy only, past a
  // nearer candidate that doesn't start with it.
  write(history(S1, "state/x.md"), "A".repeat(100));
  write(history(S2, "state/x.md"), "Z".repeat(150));
  write(join(archive, "state/x.md"), "A".repeat(100) + "B".repeat(50));
  // y: its only later copy is shorter, and it has no current copy: S1 is rewritten (a later copy exists, none starts
  // with it), S2 has no later copy.
  write(history(S1, "state/y.md"), "A".repeat(80));
  write(history(S2, "state/y.md"), "A".repeat(40));
  // w: its current path is a link to an outside file that starts with w's bytes: not a current copy, so w has no
  // later copy, and the link is counted as not counted.
  write(history(S1, "state/w.md"), "W".repeat(30));
  write(join(scratch, "outside", "w.md"), "W".repeat(30) + "X".repeat(10));
  symlinkSync(join(scratch, "outside", "w.md"), join(archive, "state/w.md"));
  // Links inside history/, to a large file and to a folder outside the archive: neither followed nor counted.
  write(join(scratch, "outside", "big.bin"), "O".repeat(5000));
  symlinkSync(join(scratch, "outside", "big.bin"), history(S2, "vm-logs/claude/p/link.jsonl"));
  symlinkSync(join(scratch, "outside"), history(S2, "vm-logs/claude/folder-link"));
  // A project whose archive has no history/ yet.
  write(join(scratch, "archive", "young", "state", "progress.md"), "z".repeat(10));
});

after(() => {
  if (scratch) {
    // In case a test stopped before giving the modes back.
    chmodSync(archive, 0o750);
    chmodSync(join(archive, "history", S1), 0o750);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("LOGS-R11: the report of a scratch archive: history's size, the redundant part, per module, the largest files", () => {
  const run = report("shop", "--dest", archive);
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.split("\n");
  for (const expected of [
    `archive-report shop: ${archive} (read only)`,
    "history/: 10 copies in 2 folders, 900 B",
    "  redundant (a byte prefix of a later copy): 3 copies, 400 B (44%)",
    "  rewritten (a later copy exists, none starts with it): 4 copies, 380 B",
    "  no later copy (none in a later folder, none current): 3 copies, 120 B",
    "  not counted: 3 entries neither a file nor a folder (links are never followed)",
    "  state: 7 copies, 500 B; redundant 1 copy, 100 B; rewritten 3 copies, 280 B; no later copy 3 copies, 120 B",
    "  vm-logs/agent-workflow: 1 copy, 100 B; redundant 0 copies, 0 B; rewritten 1 copy, 100 B; no later copy 0 copies, 0 B",
    "  vm-logs/claude: 2 copies, 300 B; redundant 2 copies, 300 B; rewritten 0 copies, 0 B; no later copy 0 copies, 0 B",
    "  300 B  vm-logs/claude/p/s.jsonl: 2 copies, 300 B redundant",
    "  250 B  state/x.md: 2 copies, 100 B redundant",
    "  120 B  state/y.md: 2 copies, 0 B redundant",
    "  100 B  vm-logs/agent-workflow/p/s.jsonl: 1 copy, 0 B redundant",
    "  30 B  state/w.md: 1 copy, 0 B redundant",
  ]) {
    assert.ok(lines.includes(expected), `missing line: ${expected}\n${run.stdout}`);
  }
  assert.doesNotMatch(run.stdout, /link\.jsonl|folder-link|big\.bin|5000|4\.9 KiB/, "a link is never listed nor its target counted");
});

test("LOGS-R11: the report writes nothing: names, sizes, modes and times unchanged, no new entry", () => {
  const before = snapshot(scratch);
  const run = report("shop", "--dest", archive);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(snapshot(scratch), before);
});

test("LOGS-R11: an archive without history/ is an empty report, not an error", () => {
  const run = report("young", "--dest", join(scratch, "archive", "young"));
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.split("\n").includes("history/: empty"), run.stdout);
});

test("LOGS-R11: a missing project: no such archive folder (exit 3), or a project the host's config doesn't declare (exit 3)", () => {
  const missing = report("ghost", "--dest", join(scratch, "archive", "ghost"));
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /ghost/);
  const notAFolder = report("shop", "--dest", join(archive, "state", "progress.md"));
  assert.equal(notAFolder.status, 3);
  // The test fixture's host file declares only its placeholder project.
  const undeclared = report("no-such-project", "--host", "nbs-nobody-and-sons");
  assert.equal(undeclared.status, 3);
  assert.match(undeclared.stderr, /no-such-project/);
  assert.equal(missing.stdout + notAFolder.stdout + undeclared.stdout, "", "no report printed");
});

test("LOGS-R11: an unreadable archive, or a folder in it, stops with exit 1 and names it", (t) => {
  if (process.getuid?.() === 0) return t.skip("root reads every folder");
  const folder = join(archive, "history", S1);
  const folderMode = lstatSync(folder).mode & 0o7777;
  const archiveMode = lstatSync(archive).mode & 0o7777;
  chmodSync(folder, 0o000);
  try {
    const inside = report("shop", "--dest", archive);
    assert.equal(inside.status, 1);
    assert.ok(inside.stderr.includes(folder), inside.stderr);
    assert.equal(inside.stdout, "", "no partial report");
  } finally {
    chmodSync(folder, folderMode);
  }
  chmodSync(archive, 0o000);
  try {
    const whole = report("shop", "--dest", archive);
    assert.equal(whole.status, 1);
    assert.ok(whole.stderr.includes(archive), whole.stderr);
    assert.equal(whole.stdout, "", "no partial report");
  } finally {
    chmodSync(archive, archiveMode);
  }
});

test("LOGS-R11: an unreadable file in history/ stops with exit 1 and names it", (t) => {
  if (process.getuid?.() === 0) return t.skip("root reads every file");
  // It has a longer current copy, so its bytes must be read to class it.
  const locked = join(archive, "history", S2, "state", "locked.md");
  const current = join(archive, "state", "locked.md");
  write(locked, "L".repeat(10));
  write(current, "L".repeat(20));
  chmodSync(locked, 0o000);
  try {
    const run = report("shop", "--dest", archive);
    assert.equal(run.status, 1);
    assert.ok(run.stderr.includes(locked), run.stderr);
    assert.equal(run.stdout, "", "no partial report");
  } finally {
    rmSync(locked, { force: true });
    rmSync(current, { force: true });
  }
});

test("LOGS-R11: a wrong command line is exit 2 with the usage", () => {
  for (const args of [[], ["shop", "other"], ["shop", "--unknown"], ["Not_A_Project", "--dest", archive]]) {
    const run = report(...args);
    assert.equal(run.status, 2, `${args.join(" ")}: ${run.stderr}`);
    assert.match(run.stderr, /Usage: node ops\/archive-report\.mjs <project> \[--host <name>\] \[--dest <folder>\]/);
  }
});

test("LOGS-R11: only folders named by a stamp are history folders: anything else in history/ is not counted, on its own line", () => {
  const stray = join(archive, "history", "backup-old");
  const note = join(archive, "history", "notes.txt");
  write(join(stray, "state", "z.md"), "z".repeat(70));
  write(note, "n".repeat(5));
  try {
    const run = report("shop", "--dest", archive);
    assert.equal(run.status, 0, run.stderr);
    const lines = run.stdout.split("\n");
    assert.ok(lines.includes("history/: 10 copies in 2 folders, 900 B"), run.stdout);
    // The links stay 3; the folder and the file not named like a stamp have their own line.
    assert.ok(lines.includes("  not counted: 3 entries neither a file nor a folder (links are never followed)"), run.stdout);
    assert.ok(lines.includes("history/: 2 entries not named like a stamp, not counted"), run.stdout);
    assert.doesNotMatch(run.stdout, /z\.md|backup-old|notes\.txt/);
  } finally {
    rmSync(stray, { recursive: true, force: true });
    rmSync(note, { force: true });
  }
});
