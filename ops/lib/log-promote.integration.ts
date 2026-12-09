// Integration tests of the promotion's file I/O (spec docs/specs/LOGS-log-retrieval.md, LOGS-S2), in scratch folders.
// Prerequisite: none (a scratch folder under the system's temporary folder; run as a user that is not root, so that a
// file made unreadable stays unreadable).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeStagingFolder, promoteAll, promoteStaged, releaseIncomingLock, takeIncomingLock } from "./log-promote-io.ts";
import { incomingPaths } from "./layout.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-log-promote-"));
after(() => {
  spawnSync("chmod", ["-R", "u+rwx", scratch]);
  rmSync(scratch, { recursive: true, force: true });
});

let count = 0;
/** A fresh destination (a project's archive), with the pass's history folder made, as the caller makes it (LOGS-R13). */
const destination = (name: string) => {
  const dest = join(scratch, `${String(++count).padStart(2, "0")}-${name}`);
  mkdirSync(dest, { recursive: true });
  const history = join(dest, "history", "20261209T150000Z");
  mkdirSync(history, { recursive: true });
  return { dest, history };
};

const put = (path: string, text: string, mtime?: Date) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (mtime) utimesSync(path, mtime, mtime);
};
const staged = (dest: string, stamp: string, relative: string) => join(incomingPaths(dest).incoming, stamp, relative);
const read = (path: string) => readFileSync(path, "utf8");

/** Every file and link left under a folder, as relative paths (folders themselves left out). */
const filesUnder = (folder: string): string[] => {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => !lstatSync(join(folder, name)).isDirectory()).sort();
};

const T1 = new Date("2026-12-09T10:00:00Z");
const T2 = new Date("2026-12-09T11:00:00Z");

test("LOGS-R1, R5: a new file moves in; the staging folder is removed once empty", () => {
  const { dest, history } = destination("new");
  put(staged(dest, "20261209T140000Z", "claude/p/s.jsonl"), "one\n", T1);
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "claude/p/s.jsonl")), "one\n");
  assert.equal(statSync(join(dest, "claude/p/s.jsonl")).mtime.getTime(), T1.getTime());
  assert.equal(counts.new, 1);
  assert.deepEqual(counts.leftStaged, []);
  assert.equal(existsSync(join(incomingPaths(dest).incoming, "20261209T140000Z")), false, "the empty staging folder is removed");
  assert.deepEqual(filesUnder(history), []);
});

test("LOGS-R4: a folder the promotion makes in the archive has mode 750", () => {
  const { dest, history } = destination("modes");
  put(staged(dest, "20261209T140000Z", "claude/new-folder/s.jsonl"), "x");
  promoteAll(dest, history);
  assert.equal(statSync(join(dest, "claude/new-folder")).mode & 0o777, 0o750);
});

test("LOGS-R1: an identical file: the archive's bytes and inode unchanged, its time set to the staged copy's, the staged copy removed", () => {
  const { dest, history } = destination("identical");
  put(join(dest, "claude/s.jsonl"), "same bytes", T1);
  const inode = statSync(join(dest, "claude/s.jsonl")).ino;
  put(staged(dest, "20261209T140000Z", "claude/s.jsonl"), "same bytes", T2);
  const counts = promoteAll(dest, history);
  const after = statSync(join(dest, "claude/s.jsonl"));
  assert.equal(read(join(dest, "claude/s.jsonl")), "same bytes");
  assert.equal(after.ino, inode);
  assert.equal(after.mtime.getTime(), T2.getTime());
  assert.equal(counts.identical, 1);
  assert.deepEqual(filesUnder(incomingPaths(dest).incoming), []);
  assert.deepEqual(filesUnder(history), []);
});

test("LOGS-D5: a grown file: the staged copy takes the archive's place, holding its bytes first; nothing in history, nothing set aside left", () => {
  const { dest, history } = destination("grown");
  put(join(dest, "agent-workflow/sessions/t.jsonl"), "line 1\n", T1);
  put(staged(dest, "20261209T140000Z", "agent-workflow/sessions/t.jsonl"), "line 1\nline 2\n", T2);
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "agent-workflow/sessions/t.jsonl")), "line 1\nline 2\n");
  assert.equal(statSync(join(dest, "agent-workflow/sessions/t.jsonl")).mtime.getTime(), T2.getTime());
  assert.equal(counts.grown, 1);
  assert.equal(counts.grownBytes, 7);
  assert.deepEqual(filesUnder(history), []);
  assert.deepEqual(filesUnder(incomingPaths(dest).incoming), [], "no staged or set-aside copy left");
});

test("LOGS-R2: a rewrite (shorter, same length with other bytes, longer with another start): the archive copy moves to the pass's history folder", () => {
  const { dest, history } = destination("rewritten");
  put(join(dest, "director/progress.md"), "long old text");
  put(join(dest, "director/roadmap.md"), "abcd");
  put(join(dest, "director/status.json"), "{}");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "short");
  put(staged(dest, "20261209T140000Z", "director/roadmap.md"), "abXd");
  put(staged(dest, "20261209T140000Z", "director/status.json"), "[] and more");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "director/progress.md")), "short");
  assert.equal(read(join(history, "director/progress.md")), "long old text");
  assert.equal(read(join(dest, "director/roadmap.md")), "abXd");
  assert.equal(read(join(history, "director/roadmap.md")), "abcd");
  assert.equal(read(join(dest, "director/status.json")), "[] and more");
  assert.equal(read(join(history, "director/status.json")), "{}");
  assert.equal(counts.rewritten, 3);
  assert.equal(counts.rewrittenBytes, "long old text".length + 4 + 2, "the bytes moved to history");
  assert.deepEqual(filesUnder(incomingPaths(dest).incoming), []);
});

test("LOGS-R2: an entry that changed type: the old one goes to history, the new one takes its place", () => {
  const { dest, history } = destination("type-change");
  put(join(dest, "director/git/ORIG"), "a file");
  put(join(dest, "director/git/refs/heads/main"), "abc\n");
  put(staged(dest, "20261209T140000Z", "director/git/ORIG/inside"), "now a folder");
  put(staged(dest, "20261209T140000Z", "director/git/refs"), "now a file");
  promoteAll(dest, history);
  assert.equal(read(join(dest, "director/git/ORIG/inside")), "now a folder");
  assert.equal(read(join(history, "director/git/ORIG")), "a file");
  assert.equal(read(join(dest, "director/git/refs")), "now a file");
  assert.equal(read(join(history, "director/git/refs/heads/main")), "abc\n");
});

test("LOGS-R5, R6: staging folders left by earlier runs are promoted oldest first", () => {
  const { dest, history } = destination("order");
  put(join(dest, "claude/s.jsonl"), "a");
  put(staged(dest, "20261209T090000Z", "claude/s.jsonl"), "ab");
  put(staged(dest, "20261209T140000Z", "claude/s.jsonl"), "abcd");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "claude/s.jsonl")), "abcd");
  assert.equal(counts.grown, 2);
  assert.deepEqual(filesUnder(history), []);
  assert.deepEqual(readdirSync(incomingPaths(dest).incoming).filter((name) => name !== ".replaced"), []);
});

test("LOGS-R13: a leftover's rewrite goes to the current pass's history folder; a second rewrite of the same file stays staged until a later pass", () => {
  const { dest, history } = destination("r13");
  put(join(dest, "director/progress.md"), "v1");
  put(staged(dest, "20261209T090000Z", "director/progress.md"), "V2");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "v3!");
  const first = promoteAll(dest, history);
  assert.equal(read(join(history, "director/progress.md")), "v1", "in the current pass's folder, not the leftover's stamp");
  assert.equal(existsSync(join(dest, "history", "20261209T090000Z")), false);
  assert.equal(read(join(dest, "director/progress.md")), "V2");
  assert.deepEqual(first.leftStaged, ["20261209T140000Z/director/progress.md"]);
  assert.equal(read(staged(dest, "20261209T140000Z", "director/progress.md")), "v3!", "never removed unpromoted");
  const nextHistory = join(dest, "history", "20261209T160000Z");
  mkdirSync(nextHistory);
  const second = promoteAll(dest, nextHistory);
  assert.deepEqual(second.leftStaged, []);
  assert.equal(read(join(dest, "director/progress.md")), "v3!");
  assert.equal(read(join(nextHistory, "director/progress.md")), "V2");
});

test("LOGS-R5: an entry that can't be promoted (unreadable) stays staged and named; the rest is promoted; a later run promotes it once the cause is gone", () => {
  const { dest, history } = destination("unreadable");
  put(join(dest, "claude/a.jsonl"), "a");
  put(staged(dest, "20261209T140000Z", "claude/a.jsonl"), "ab");
  put(staged(dest, "20261209T140000Z", "claude/b.jsonl"), "b");
  chmodSync(staged(dest, "20261209T140000Z", "claude/a.jsonl"), 0o000);
  const counts = promoteAll(dest, history);
  assert.deepEqual(counts.leftStaged, ["20261209T140000Z/claude/a.jsonl"]);
  assert.equal(read(join(dest, "claude/a.jsonl")), "a", "the archive copy unchanged");
  assert.equal(read(join(dest, "claude/b.jsonl")), "b");
  chmodSync(staged(dest, "20261209T140000Z", "claude/a.jsonl"), 0o640);
  const later = promoteAll(dest, history);
  assert.deepEqual(later.leftStaged, []);
  assert.equal(read(join(dest, "claude/a.jsonl")), "ab");
  assert.equal(existsSync(join(incomingPaths(dest).incoming, "20261209T140000Z")), false);
});

test("LOGS-R5: a rewrite whose history path is taken stays staged, the archive copy untouched", () => {
  const { dest, history } = destination("history-taken");
  put(join(dest, "director/progress.md"), "old");
  put(join(history, "director/progress.md"), "already there");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "new!");
  const counts = promoteAll(dest, history);
  assert.deepEqual(counts.leftStaged, ["20261209T140000Z/director/progress.md"]);
  assert.equal(read(join(dest, "director/progress.md")), "old");
  assert.equal(read(join(history, "director/progress.md")), "already there");
});

test("LOGS-R7: a link and a FIFO planted in staging are never followed or moved in; they stay, named printably", () => {
  const { dest, history } = destination("hostile-staged");
  const outside = join(scratch, "outside-staged.txt");
  put(outside, "outside");
  mkdirSync(join(incomingPaths(dest).incoming, "20261209T140000Z", "claude"), { recursive: true });
  symlinkSync(outside, staged(dest, "20261209T140000Z", "claude/l\x1bnk"));
  assert.equal(spawnSync("mkfifo", [staged(dest, "20261209T140000Z", "claude/fifo")]).status, 0);
  const counts = promoteAll(dest, history);
  assert.deepEqual([...counts.leftStaged].sort(), ["20261209T140000Z/claude/fifo", "20261209T140000Z/claude/l?nk"]);
  assert.equal(existsSync(join(dest, "claude", "l\x1bnk")), false);
  assert.equal(existsSync(join(dest, "claude", "fifo")), false);
  assert.equal(read(outside), "outside");
});

test("LOGS-R7: an archive file or folder that is a link is never written through; the staged entry stays", () => {
  const { dest, history } = destination("hostile-archive");
  const outsideFile = join(scratch, "outside-file.txt");
  const outsideDir = join(scratch, "outside-dir");
  put(outsideFile, "keep");
  mkdirSync(outsideDir);
  mkdirSync(join(dest, "claude"), { recursive: true });
  symlinkSync(outsideFile, join(dest, "claude/s.jsonl"));
  symlinkSync(outsideDir, join(dest, "director"));
  put(staged(dest, "20261209T140000Z", "claude/s.jsonl"), "keep and more");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "x");
  const counts = promoteAll(dest, history);
  assert.deepEqual([...counts.leftStaged].sort(), ["20261209T140000Z/claude/s.jsonl", "20261209T140000Z/director"]);
  assert.equal(read(outsideFile), "keep");
  assert.deepEqual(readdirSync(outsideDir), []);
  assert.ok(lstatSync(join(dest, "claude/s.jsonl")).isSymbolicLink(), "the link itself left as it was");
});

test("LOGS-D5, R6: a copy set aside by an interrupted replacement is put back when its place is empty, then the staged copy promoted", () => {
  const { dest, history } = destination("recover-restore");
  put(join(incomingPaths(dest).replaced, "claude/s.jsonl"), "abc", T1);
  put(staged(dest, "20261209T140000Z", "claude/s.jsonl"), "abcdef", T2);
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "claude/s.jsonl")), "abcdef");
  assert.equal(counts.grown, 1);
  assert.deepEqual(filesUnder(incomingPaths(dest).incoming), []);
  assert.deepEqual(filesUnder(history), []);
});

test("LOGS-D5, R6: a set-aside copy whose bytes the archive file already starts with is removed; one it doesn't is kept and named", () => {
  const { dest, history } = destination("recover-check");
  put(join(dest, "claude/done.jsonl"), "abcdef");
  put(join(incomingPaths(dest).replaced, "claude/done.jsonl"), "abc");
  put(join(dest, "claude/odd.jsonl"), "xyz123");
  put(join(incomingPaths(dest).replaced, "claude/odd.jsonl"), "abc");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "claude/done.jsonl")), "abcdef");
  assert.equal(existsSync(join(incomingPaths(dest).replaced, "claude/done.jsonl")), false);
  assert.equal(read(join(incomingPaths(dest).replaced, "claude/odd.jsonl")), "abc", "raw-log bytes the archive doesn't hold: never removed");
  assert.equal(read(join(dest, "claude/odd.jsonl")), "xyz123");
  assert.deepEqual(counts.leftStaged, [".replaced/claude/odd.jsonl"]);
});

test("LOGS-D5, R5: a kept set-aside copy is never overwritten: a later growth of the same file stays staged, both named", () => {
  const { dest, history } = destination("replaced-taken");
  put(join(dest, "claude/odd.jsonl"), "xyz123");
  put(join(incomingPaths(dest).replaced, "claude/odd.jsonl"), "abc");
  put(staged(dest, "20261209T140000Z", "claude/odd.jsonl"), "xyz123456");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(incomingPaths(dest).replaced, "claude/odd.jsonl")), "abc");
  assert.equal(read(join(dest, "claude/odd.jsonl")), "xyz123");
  assert.equal(read(staged(dest, "20261209T140000Z", "claude/odd.jsonl")), "xyz123456");
  assert.deepEqual([...counts.leftStaged].sort(), [".replaced/claude/odd.jsonl", "20261209T140000Z/claude/odd.jsonl"]);
});

test("LOGS-R6: a stop between the history move and the new copy's move: the staged copy moves in, history unchanged", () => {
  const { dest, history } = destination("stop-after-history");
  put(join(history, "director/progress.md"), "old");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "new");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(dest, "director/progress.md")), "new");
  assert.equal(read(join(history, "director/progress.md")), "old");
  assert.equal(counts.new, 1);
});

test("LOGS-D5, R7: a set-aside copy whose place holds a link is kept and named, never compared through the link", () => {
  const { dest, history } = destination("recover-link");
  const outside = join(scratch, "outside-recover.txt");
  put(outside, "abcdef");
  mkdirSync(join(dest, "claude"), { recursive: true });
  symlinkSync(outside, join(dest, "claude/s.jsonl"));
  put(join(incomingPaths(dest).replaced, "claude/s.jsonl"), "abc");
  const counts = promoteAll(dest, history);
  assert.equal(read(join(incomingPaths(dest).replaced, "claude/s.jsonl")), "abc");
  assert.deepEqual(counts.leftStaged, [".replaced/claude/s.jsonl"]);
  assert.equal(read(outside), "abcdef");
});

test("LOGS-R4: the pass's staging folder is made exclusively", () => {
  const { dest } = destination("staging-folder");
  const path = makeStagingFolder(dest, "20261209T140000Z");
  assert.equal(path, join(incomingPaths(dest).incoming, "20261209T140000Z"));
  assert.ok(statSync(path).isDirectory());
  assert.throws(() => makeStagingFolder(dest, "20261209T140000Z"), /EEXIST|exists/);
});

test("LOGS-R8: a destination's lock: a second taker is told who holds it, never waits; released, it can be taken again; a stale lock is replaced", () => {
  const { dest } = destination("lock");
  assert.deepEqual(takeIncomingLock(dest, "hourly pass", T1), { ok: true });
  const second = takeIncomingLock(dest, "pull", T1);
  assert.equal(second.ok, false);
  assert.ok("holder" in second && second.holder.what === "hourly pass" && second.holder.pid === process.pid);
  releaseIncomingLock(dest);
  assert.equal(existsSync(incomingPaths(dest).lock), false);
  // A lock left by a run that is gone (another boot): replaced.
  writeFileSync(incomingPaths(dest).lock, JSON.stringify({ bootId: "an-old-boot", pid: 4242, start: "1", what: "old", started: T1.toISOString() }));
  assert.deepEqual(takeIncomingLock(dest, "hourly pass", T2), { ok: true });
  releaseIncomingLock(dest);
});

test("LOGS-R7, VM-D16 (review): a name with a newline or a tab stays on one line, in the counts and in what is said", () => {
  const { dest, history } = destination("newline-name");
  mkdirSync(join(incomingPaths(dest).incoming, "20261209T140000Z", "claude"), { recursive: true });
  assert.equal(spawnSync("mkfifo", [staged(dest, "20261209T140000Z", "claude/a\nfake journal line: promoted\tok")]).status, 0);
  const said: string[] = [];
  const counts = promoteAll(dest, history, (line) => said.push(line));
  assert.deepEqual(counts.leftStaged, ["20261209T140000Z/claude/a?fake journal line: promoted?ok"]);
  assert.equal(said.length, 1);
  assert.doesNotMatch(said[0], /[\n\t]/);
});

test("LOGS-R5 (review): an entry left staged is said with its reason; one stamp that is not a folder doesn't stop the others", () => {
  const { dest, history } = destination("reasons");
  put(join(dest, "director/progress.md"), "old");
  put(join(history, "director/progress.md"), "taken");
  put(staged(dest, "20261209T140000Z", "director/progress.md"), "new!");
  put(join(incomingPaths(dest).incoming, "20261209T080000Z"), "a file where a staging folder would be");
  put(staged(dest, "20261209T150000Z", "claude/s.jsonl"), "s");
  const said: string[] = [];
  const counts = promoteAll(dest, history, (line) => said.push(line));
  assert.deepEqual([...counts.leftStaged].sort(), ["20261209T080000Z", "20261209T140000Z/director/progress.md"]);
  assert.equal(read(join(dest, "claude/s.jsonl")), "s", "the later stamp still promoted");
  assert.ok(said.some((line) => /director\/progress\.md: .*history path is taken/.test(line)), said.join("\n"));
  assert.ok(said.some((line) => /20261209T080000Z: .*not a folder/.test(line)), said.join("\n"));
});

test("LOGS-R8 (review): the lock held by another process: this one is told who holds it, never waits", () => {
  const { dest } = destination("lock-two-processes");
  const module = new URL("./log-promote-io.ts", import.meta.url).href;
  const lockedChild = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { spawn } from "node:child_process";
       import { takeIncomingLock } from ${JSON.stringify(module)};
       const child = spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(`import { takeIncomingLock } from ${JSON.stringify(module)}; takeIncomingLock(${JSON.stringify(dest)}, "holder", new Date()); console.log("held"); setTimeout(() => {}, 5000);`)}], { stdio: ["ignore", "pipe", "inherit"] });
       child.stdout.once("data", () => { const started = Date.now(); const r = takeIncomingLock(${JSON.stringify(dest)}, "second", new Date()); console.log(JSON.stringify({ ok: r.ok, what: r.holder?.what, ms: Date.now() - started })); child.kill(); });`,
    ],
    { encoding: "utf8", timeout: 20000 },
  );
  const result = JSON.parse(lockedChild.stdout.trim().split("\n").pop() ?? "{}");
  assert.equal(result.ok, false, lockedChild.stdout + lockedChild.stderr);
  assert.equal(result.what, "holder");
  assert.ok(result.ms < 1000, "never waits");
});

test("LOGS-R5: after a module's copy, only that module's staged entries are promoted; its emptied folders go, the stamp's folder and other stamps stay", () => {
  const { dest, history } = destination("one-module");
  put(staged(dest, "20261209T150000Z", "vm-logs/claude/p/s.jsonl"), "one\n", T1);
  put(staged(dest, "20261209T150000Z", "state/progress.md"), "not yet");
  put(staged(dest, "20261209T140000Z", "vm-logs/claude/old.jsonl"), "left by a pass");
  const counts = promoteStaged(dest, history, "20261209T150000Z", "vm-logs/claude");
  assert.equal(read(join(dest, "vm-logs/claude/p/s.jsonl")), "one\n");
  assert.equal(counts.new, 1);
  assert.deepEqual(counts.leftStaged, []);
  const incoming = incomingPaths(dest).incoming;
  assert.equal(existsSync(join(incoming, "20261209T150000Z", "vm-logs")), false, "the module's emptied folders are removed");
  assert.equal(read(join(incoming, "20261209T150000Z", "state/progress.md")), "not yet", "another module's staged copy waits for its own promotion");
  assert.equal(read(join(incoming, "20261209T140000Z", "vm-logs/claude/old.jsonl")), "left by a pass", "an earlier stamp is promoteAll's");
  assert.equal(existsSync(join(dest, "vm-logs/claude/old.jsonl")), false);
});

test("LOGS-R4: the module's archive folder is made (750) when missing; nothing staged for the module counts nothing", () => {
  const { dest, history } = destination("module-folder");
  put(staged(dest, "20261209T150000Z", "vm-logs/agent-workflow/a.md"), "a");
  const counts = promoteStaged(dest, history, "20261209T150000Z", "vm-logs/agent-workflow");
  assert.equal(counts.new, 1);
  assert.equal(statSync(join(dest, "vm-logs/agent-workflow")).mode & 0o777, 0o750);
  assert.deepEqual(promoteStaged(dest, history, "20261209T150000Z", "state"), { new: 0, identical: 0, grown: 0, grownBytes: 0, rewritten: 0, rewrittenBytes: 0, leftStaged: [] });
});

test("LOGS-R7: a module's archive folder that is a link is never written through: its staged entries stay, named", () => {
  const { dest, history } = destination("module-link");
  const elsewhere = join(scratch, "elsewhere-module");
  mkdirSync(elsewhere, { recursive: true });
  mkdirSync(join(dest, "vm-logs"), { recursive: true });
  symlinkSync(elsewhere, join(dest, "vm-logs/claude"));
  put(staged(dest, "20261209T150000Z", "vm-logs/claude/s.jsonl"), "x");
  const said: string[] = [];
  const counts = promoteStaged(dest, history, "20261209T150000Z", "vm-logs/claude", (line) => said.push(line));
  assert.equal(counts.new, 0);
  assert.equal(counts.leftStaged.length, 1);
  assert.deepEqual(readdirSync(elsewhere), [], "nothing written through the link");
  assert.equal(read(staged(dest, "20261209T150000Z", "vm-logs/claude/s.jsonl")), "x");
  assert.equal(said.length, 1);
});

test("LOGS-R7: a link one level up the module's archive folder (`<dest>/vm-logs`) is never written through either", () => {
  const { dest, history } = destination("module-parent-link");
  const elsewhere = join(scratch, "elsewhere-parent");
  mkdirSync(join(elsewhere, "claude"), { recursive: true });
  symlinkSync(elsewhere, join(dest, "vm-logs"));
  put(staged(dest, "20261209T150000Z", "vm-logs/claude/s.jsonl"), "x");
  const counts = promoteStaged(dest, history, "20261209T150000Z", "vm-logs/claude");
  assert.equal(counts.leftStaged.length, 1);
  assert.deepEqual(readdirSync(join(elsewhere, "claude")), [], "nothing written through the link");
});

test("LOGS-R5 (review): past the pass's time, the walk stops: what is left stays staged, said once per folder, promoted by a later run", () => {
  const { dest, history } = destination("deadline");
  for (const name of ["a", "b", "c"]) put(staged(dest, "20261209T140000Z", `state/${name}.md`), name);
  const said: string[] = [];
  const counts = promoteAll(dest, history, (line) => said.push(line), Date.now() - 1);
  assert.equal(counts.new, 0);
  assert.equal(existsSync(join(dest, "state")), false, "nothing promoted");
  assert.equal(said.filter((line) => /time is up/.test(line)).length, 1, said.join("\n"));
  assert.deepEqual(filesUnder(join(incomingPaths(dest).incoming, "20261209T140000Z")), ["state/a.md", "state/b.md", "state/c.md"]);
  assert.equal(promoteAll(dest, history).new, 3, "a later run promotes them");
});

test("LOGS-R5 (review): time running out inside nested folders and several staging folders is said, and counted, once", () => {
  const { dest, history } = destination("deadline-nested");
  put(staged(dest, "20261209T140000Z", "state/a/deep/x.md"), "x");
  put(staged(dest, "20261209T140000Z", "state/b.md"), "b");
  put(staged(dest, "20261209T150000Z", "state/c.md"), "c");
  const said: string[] = [];
  const counts = promoteAll(dest, history, (line) => said.push(line), Date.now() - 1);
  assert.equal(said.filter((line) => /time is up/.test(line)).length, 1, said.join("\n"));
  assert.equal(counts.leftStaged.length, 1);
});
