// Integration (VM-R18): the director's files provision-vm stages are the committed ones, never local changes; their
// hash is the one the VM's command prints for the same files at the same paths.
// Prerequisite: git and sha256sum. Run: node --test ops/lib/director-files-tree.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { VM_LAYER } from "./base-image-content.mjs";
import { readDirectorFiles, stageDirectorFiles } from "./director-files-tree.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-director-files-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const git = (repo, ...args) => {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const contentOf = (source) => `committed ${source}\n`;
const repoWithLayer = (name, { leave = [] } = {}) => {
  const repo = join(scratch, name);
  for (const file of VM_LAYER.filter((candidate) => !leave.includes(candidate.source))) {
    mkdirSync(dirname(join(repo, file.source)), { recursive: true });
    writeFileSync(join(repo, file.source), contentOf(file.source));
  }
  git(repo, "init", "--quiet");
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@nbs.invalid", "commit", "--quiet", "-m", "layer");
  return repo;
};

test("VM-R18: a clean checkout: every file staged as committed, laid out as in the repo, with HEAD's commit", () => {
  const repo = repoWithLayer("clean");
  const facts = stageDirectorFiles(repo);
  assert.equal(facts.directorFilesError, null);
  assert.equal(facts.directorFilesDirty, false);
  assert.equal(facts.directorFilesCommit, git(repo, "rev-parse", "HEAD").trim());
  for (const file of VM_LAYER) assert.equal(readFileSync(join(facts.directorFilesDir, file.source), "utf8"), contentOf(file.source));
});

test("VM-R18: the host's hash is what sha256sum prints in the VM for the same files at their paths", () => {
  const facts = readDirectorFiles(repoWithLayer("hash"));
  // The VM's command, on a copy of the layer under a scratch root: the paths are the targets, rooted there.
  const root = join(scratch, "vm-root");
  for (const file of VM_LAYER) {
    mkdirSync(dirname(join(root, file.target)), { recursive: true });
    writeFileSync(join(root, file.target), contentOf(file.source));
  }
  const listed = spawnSync("sha256sum", VM_LAYER.map((file) => `.${file.target}`), { cwd: root, encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  // Rooted at /: the "./" prefix taken off each path, as the VM's absolute paths print.
  const lines = listed.stdout.replaceAll("  ./", "  /");
  const hashed = spawnSync("sha256sum", [], { input: lines, encoding: "utf8" });
  assert.equal(facts.hash, hashed.stdout.split(" ")[0]);
});

test("VM-R18: an uncommitted change is never staged; it is a note", () => {
  const repo = repoWithLayer("dirty");
  const clean = readDirectorFiles(repo).hash;
  const loop = VM_LAYER.find((file) => file.source.endsWith("director-loop.mjs")).source;
  writeFileSync(join(repo, loop), "edited, untested\n");
  const facts = stageDirectorFiles(repo);
  assert.equal(facts.directorFilesDirty, true);
  assert.equal(readFileSync(join(facts.directorFilesDir, loop), "utf8"), contentOf(loop));
  assert.equal(facts.directorFilesHash, clean, "the hash of the committed files");
});

test("VM-R18: a file of the layer missing from the commit, or no checkout: an error the plan stops on, nothing staged", () => {
  const missing = VM_LAYER.find((file) => file.source.endsWith("TASK.md")).source;
  const partial = stageDirectorFiles(repoWithLayer("partial", { leave: [missing] }));
  assert.match(partial.directorFilesError, new RegExp(`^${missing.replaceAll(".", "\\.")}: not in the last commit`));
  assert.equal(partial.directorFilesDir, undefined);
  const empty = join(scratch, "not-a-repo");
  mkdirSync(empty);
  assert.match(stageDirectorFiles(empty).directorFilesError, /^skills\/director: no commit to read/);
});
