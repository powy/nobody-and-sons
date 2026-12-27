// Integration (VM-R18): the director files' install script, run by bash as one argument (as ssh gives it to the VM),
// on a scratch folder that stands for the VM's root, with sudo, systemctl and tmux replaced by stand-ins.
// Prerequisite: bash and coreutils. Run: node --test ops/lib/provision-director-files-install.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { VM_LAYER } from "./base-image-content.mjs";
import { DIRECTOR_FILES_STAMP, directorFilesHash } from "./director-files.mjs";
import { DIRECTOR_RUNNING_EXIT, VM_DIRECTOR_FILES_DIR, installDirectorFilesScript } from "./provision-vm-plan.mjs";

const COMMIT = "1234567890abcdef1234567890abcdef12345678";
const scratch = mkdtempSync(join(tmpdir(), "nbs-install-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// sudo: refuses a path outside the scratch root, fails on the command FAIL_ON names, and can't give a file to root.
const SUDO = `#!/bin/bash
shift
for a in "$@"; do case "$a" in "$ROOT"/*) ;; /*) echo "outside the scratch root: $a" >&2; exit 99;; esac; done
[ -n "$FAIL_ON" ] && [[ "$*" == $FAIL_ON ]] && exit 1
args=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2;; *) args+=("$1"); shift;; esac; done
"\${args[@]}"
`;
// systemctl: the director's state is "active" from the check number RUNNING_FROM on (0: never).
const SYSTEMCTL = `#!/bin/bash
[ "$2" = show ] || exit 0
echo x >> "$ROOT/checks"; n=$(wc -l < "$ROOT/checks")
if [ "$RUNNING_FROM" -gt 0 ] && [ "$n" -ge "$RUNNING_FROM" ]; then echo active; else echo inactive; fi
`;

const write = (path, content, mode = 0o644) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
};

/** A VM's root with old director files installed and the new ones staged, and the script run in it. */
const install = (name, { failOn = "", runningFrom = 0 } = {}) => {
  const root = join(scratch, name);
  for (const file of VM_LAYER) {
    write(join(root, file.target), "old\n");
    write(join(root, VM_DIRECTOR_FILES_DIR, file.source), `new ${file.source}\n`);
  }
  write(join(root, "opt/nbs/node/bin/node"), "", 0o755);
  write(join(root, "bin/sudo"), SUDO, 0o755);
  write(join(root, "bin/systemctl"), SYSTEMCTL, 0o755);
  write(join(root, "bin/tmux"), "#!/bin/bash\nexit 1\n", 0o755);
  mkdirSync(join(root, "tmp"));
  const hash = directorFilesHash(VM_LAYER.map((file) => ({ target: join(root, file.target), content: Buffer.from(`new ${file.source}\n`) })));
  const script = installDirectorFilesScript("shop", COMMIT, hash).replace(/(?<=[\s'])\/(?:home\/agent|etc|usr\/local|var\/lib|opt\/nbs)\//g, `${root}$&`);
  const env = { PATH: `${join(root, "bin")}:/usr/bin:/bin`, HOME: root, TMPDIR: join(root, "tmp"), ROOT: root, FAIL_ON: failOn, RUNNING_FROM: String(runningFrom) };
  const run = spawnSync("bash", ["-c", script], { encoding: "utf8", env });
  assert.equal(run.error, undefined, `the script couldn't start: ${run.error?.message}`);
  const installed = VM_LAYER.map((file) => readFileSync(join(root, file.target), "utf8"));
  const left = VM_LAYER.filter((file) => existsSync(join(root, `${file.target}.nbs-new`))).map((file) => file.target);
  return { root, run, installed, left };
};
const allOld = VM_LAYER.map(() => "old\n");
const allNew = VM_LAYER.map((file) => `new ${file.source}\n`);
const last = VM_LAYER.at(-1).target;

test("VM-R18: every file is replaced, no temporary name is left, and the commit is recorded", () => {
  const { root, run, installed, left } = install("done");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(installed, allNew);
  assert.deepEqual(left, []);
  assert.match(readFileSync(join(root, DIRECTOR_FILES_STAMP), "utf8"), new RegExp(`^commit=${COMMIT}$`, "m"));
});

test("VM-R18: a failed install changes no file and removes every temporary name", () => {
  const { run, installed, left } = install("install-fails", { failOn: `install -D *${last}.nbs-new` });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(installed, allOld);
  assert.deepEqual(left, []);
});

test("VM-R18: a failed rename stops the install and removes the temporary names left", () => {
  const { root, run, installed, left } = install("rename-fails", { failOn: `mv -f *${last}` });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(installed, [...allNew.slice(0, -1), "old\n"]);
  assert.deepEqual(left, []);
  assert.equal(existsSync(join(root, DIRECTOR_FILES_STAMP)), false, "no commit recorded");
});

test("VM-R18: a running director refuses the install, before it or just before the renames, with the list of what would change", () => {
  for (const runningFrom of [1, 2]) {
    const { run, installed, left } = install(`running-${runningFrom}`, { runningFrom });
    assert.equal(run.status, DIRECTOR_RUNNING_EXIT, run.stderr);
    for (const file of VM_LAYER) assert.ok(run.stdout.includes(`${file.target}\n`), file.target);
    assert.deepEqual(installed, allOld);
    assert.deepEqual(left, []);
  }
});
