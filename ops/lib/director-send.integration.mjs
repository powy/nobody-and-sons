// Integration (CUT-R11, CUT-S2): nbs director send on scratch folders, the VM stood in for by its script run by bash in
// a scratch home, with the real nbs-director and its check.
// Prerequisites: bash, git, diffutils. Run: node --test ops/lib/director-send.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runDirectorSend } from "./director-send-io.ts";
import { directorFolder } from "./director-goals.mjs";

const LAUNCHER = "/usr/local/bin/nbs-director";
const launcher = new URL("../../skills/director/nbs-director", import.meta.url).pathname;
const helper = new URL("../../skills/director/director-check.mjs", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "nbs-director-send-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const STAMP = "20261226T100203Z";
const LIVE = {
  "roadmap.md": "- a: A\n- b: B\n  - after: a\n- c: C\n",
  "goals.md": "# Goals\n",
  "settings.json": '{"keepGoing": true}\n',
  "cuts/old.md": "## b\n",
  "briefs/kept.md": "a brief\n",
  "corrections/20261225T100000Z-a.md": "a remark\n",
  "status.json": "{}\n",
  "tasks/a.json": JSON.stringify({ id: "a", branch: "feat/a", state: "done", attempts: [] }),
};
const SENT = {
  "roadmap.md": "- a: A\n- b: B, said better\n  - after: a\n- d: D\n",
  "settings.json": '{"keepGoing": false}\n',
  "cuts/new.md": "## b\n\nthe cut\n",
  "briefs/more/one.md": "another brief\n",
};
const writeAll = (folder, files) => {
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
};
/** Every file under a folder with its text, and every folder (null). */
const snapshot = (folder) =>
  Object.fromEntries(
    readdirSync(folder, { recursive: true })
      .sort()
      .map((path) => [path, statSync(join(folder, path)).isFile() ? readFileSync(join(folder, path), "utf8") : null]),
  );
const filesOf = (folder) => Object.fromEntries(Object.entries(snapshot(folder)).filter(([, text]) => text !== null));

let count = 0;
/** A sent folder, a project's director's folder in a scratch home, and the run of the command on them. */
const fresh = ({ sent = SENT, live = LIVE, domain = { domainState: "running" }, command, profile } = {}) => {
  const base = join(scratch, `case-${count++}`);
  const home = join(base, "home");
  const plan = join(base, "my plan");
  const director = join(home, "director", "shop");
  writeAll(plan, sent);
  mkdirSync(home, { recursive: true });
  if (live) writeAll(director, live);
  if (profile) writeFileSync(join(home, ".bash_profile"), profile);
  const checker = join(base, "nbs-director");
  writeFileSync(checker, command ?? `#!/bin/bash\nexec bash ${launcher} "$@"\n`);
  chmodSync(checker, 0o755);
  const calls = [];
  const vm = {
    observeDomain: () => domain,
    vmAccess: () => ({ address: "192.0.2.1", knownHostsFile: "/dev/null" }),
    runInVm: (_access, script, { input }) => {
      calls.push(script);
      const local = script.replaceAll(directorFolder("shop"), director).replaceAll(LAUNCHER, checker);
      const result = spawnSync("bash", ["-lic", local], { input, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, NBS_NODE: process.execPath, NBS_DIRECTOR_CHECK: helper } });
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr, status: result.status, ...(result.status === 0 ? {} : { error: result.stderr.trim().split("\n").at(-1) || `exit ${result.status}` }) };
    },
  };
  const said = [];
  const complained = [];
  const run = (more = {}) =>
    runDirectorSend({}, { name: "shop" }, plan, { dryRun: false, clock: () => new Date("2026-12-26T10:02:03Z"), say: (line) => said.push(line), complain: (line) => complained.push(line), vm, ...more });
  return { home, plan, director, said, complained, calls, vm, run };
};
const refusedUntouched = (p, pattern, more) => {
  const before = existsSync(p.director) ? snapshot(p.director) : null;
  assert.equal(p.run(more), 1);
  assert.match(p.complained.join("\n"), pattern);
  if (before) assert.deepEqual(snapshot(p.director), before);
};

test("CUT-R11: a folder refused by the check is not installed, and every problem is said", () => {
  const p = fresh({ sent: { ...SENT, "settings.json": '{"nope": 1}', "cuts/new.md": "## z\n" } });
  refusedUntouched(p, /settings\.json: unknown key nope[\s\S]*cuts\/new\.md line 1: "z" names no item[\s\S]*nothing installed/);
  assert.deepEqual(p.said, []);
});

test("CUT-R11: an accepted folder is installed, what it replaces kept in sent/<stamp>/, the state left as it was, the removed item named", () => {
  const p = fresh();
  assert.equal(p.run(), 0, p.complained.join("\n"));
  const { "cuts/old.md": _gone, ...left } = LIVE;
  assert.deepEqual(filesOf(p.director), {
    ...left,
    ...SENT,
    [`sent/${STAMP}/roadmap.md`]: LIVE["roadmap.md"],
    [`sent/${STAMP}/settings.json`]: LIVE["settings.json"],
    [`sent/${STAMP}/cuts/old.md`]: LIVE["cuts/old.md"],
  });
  assert.equal(statSync(join(p.director, "roadmap.md")).mode & 0o777, 0o600);
  const said = p.said.join("\n");
  assert.match(said, /removed from the roadmap: c: C/);
  assert.match(said, new RegExp(`sent/${STAMP}`));
  for (const path of Object.keys(SENT)) assert.ok(said.includes(path), path);
  assert.deepEqual(readdirSync(p.home), ["director"], "nothing left in the home, no loop's lock or log");
});

test("CUT-Q8: a live file is replaced by a whole new one, never written in place nor moved away", () => {
  const p = fresh();
  for (const name of ["roadmap.md", "settings.json"]) linkSync(join(p.director, name), join(p.home, `before-${name}`));
  assert.equal(p.run(), 0, p.complained.join("\n"));
  for (const name of ["roadmap.md", "settings.json"]) {
    const before = join(p.home, `before-${name}`);
    assert.equal(readFileSync(before, "utf8"), LIVE[name], `${name} was written in place`);
    assert.notEqual(statSync(join(p.director, "sent", STAMP, name)).ino, statSync(before).ino, `${name} was moved away`);
  }
});

test("CUT-R11: the same folder sent again changes nothing and keeps nothing", () => {
  const p = fresh();
  assert.equal(p.run(), 0, p.complained.join("\n"));
  const before = snapshot(p.director);
  assert.equal(p.run({ clock: () => new Date("2026-12-26T11:00:00Z") }), 0, p.complained.join("\n"));
  assert.deepEqual(snapshot(p.director), before);
  assert.match(p.said.at(-1), /nothing to change/);
});

test("CUT-R11: the dry run runs the check, lists the files that would change with their count of lines, and changes nothing", () => {
  const p = fresh();
  const before = snapshot(p.director);
  assert.equal(p.run({ dryRun: true }), 0, p.complained.join("\n"));
  assert.deepEqual(snapshot(p.director), before);
  const lineOf = (path) => p.said.find((line) => line.includes(path)) ?? `no line for ${path}`;
  assert.match(lineOf("roadmap.md"), /\+2 -2\b/);
  assert.match(lineOf("settings.json"), /\+1 -1\b/);
  assert.match(lineOf("cuts/new.md"), /\+3 -0\b/);
  assert.match(lineOf("cuts/old.md"), /\+0 -1\b/);
  assert.match(lineOf("briefs/more/one.md"), /\+1 -0\b/);
  assert.equal(p.said.some((line) => line.includes("goals.md") || line.includes("briefs/kept.md")), false, "only what would change");
  assert.match(p.said.join("\n"), /removed from the roadmap: c: C/);
  refusedUntouched(fresh({ sent: { "roadmap.md": "- z: Z\n" } }), /a is already started/, { dryRun: true });
});

test("CUT-R11: a started item changed or vanished is refused by name; a live roadmap that doesn't parse refuses too", () => {
  refusedUntouched(fresh({ sent: { "roadmap.md": "- a: Another title\n- b: B\n" } }), /a is already started/);
  refusedUntouched(fresh({ sent: { "roadmap.md": "- b: B\n" } }), /a is already started/);
  refusedUntouched(fresh({ live: { ...LIVE, "roadmap.md": "- Bad: x\n" } }), /director's roadmap\.md/);
});

test("CUT-Q18: what the sent folder lacks stays as it is; a sent briefs/ only adds or replaces; an empty cuts/ removes every section", () => {
  const p = fresh({ sent: { "goals.md": "# Other goals\n", "briefs/kept.md": "changed\n" } });
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.deepEqual(filesOf(p.director), { ...LIVE, "goals.md": "# Other goals\n", "briefs/kept.md": "changed\n", [`sent/${STAMP}/goals.md`]: LIVE["goals.md"], [`sent/${STAMP}/briefs/kept.md`]: LIVE["briefs/kept.md"] });
  const empty = fresh({ sent: {} });
  mkdirSync(join(empty.plan, "cuts"));
  assert.equal(empty.run(), 0, empty.complained.join("\n"));
  assert.deepEqual(readdirSync(join(empty.director, "cuts")), []);
  assert.equal(readFileSync(join(empty.director, "sent", STAMP, "cuts", "old.md"), "utf8"), LIVE["cuts/old.md"]);
});

test("CUT-R11: an item started between the check and the roadmap's install stops it there: the old roadmap stays, and what was installed is said", () => {
  const startsB = `#!/bin/bash\nif [ -e "$HOME/checked" ]; then echo '{"id":"b","branch":"feat/b","state":"running","attempts":[]}' > "$HOME/director/shop/tasks/b.json"; fi\ntouch "$HOME/checked"\nexec bash ${launcher} "$@"\n`;
  const p = fresh({ command: startsB });
  assert.equal(p.run(), 1);
  const { "cuts/old.md": _gone, ...left } = LIVE;
  const { "roadmap.md": _notInstalled, ...installed } = SENT;
  const { "tasks/b.json": _started, ...found } = filesOf(p.director);
  assert.deepEqual(found, { ...left, ...installed, [`sent/${STAMP}/settings.json`]: LIVE["settings.json"], [`sent/${STAMP}/cuts/old.md`]: LIVE["cuts/old.md"] }, "roadmap.md goes last, after the rest");
  const said = p.complained.join("\n");
  assert.match(said, /b is already started/);
  assert.match(said, /cuts\/new\.md/);
  assert.match(said, new RegExp(`sent/${STAMP}`));
  assert.doesNotMatch(said, /nothing installed/);
});

test("CUT-R11: an old launcher installs nothing, whatever its exit, and what it said is shown, printable", () => {
  refusedUntouched(fresh({ command: '#!/bin/bash\necho "No repo at $HOME/$1" >&2\nexit 1\n' }), /No repo at .*\/check[\s\S]*nothing installed/);
  const p = fresh({ command: "#!/bin/bash\nprintf 'a \\033[31mstatus\\n'\n" });
  refusedUntouched(p, /a .*status[\s\S]*nothing installed/);
  assert.doesNotMatch(p.complained.join("\n"), /\x1b/);
});

test("CUT-R11: dotfiles that print, set -e or define commands change nothing; one that reads the input is caught", () => {
  const p = fresh({ profile: "echo hello\nset -e\nset -o noclobber\ncp() { echo hijacked; }\nmv() { echo hijacked; }\ncd() { builtin cd \"$@\" && ls; }\nalias cat='echo hijacked'\n" });
  assert.equal(p.run(), 0, p.complained.join("\n"));
  assert.equal(readFileSync(join(p.director, "roadmap.md"), "utf8"), SENT["roadmap.md"]);
  refusedUntouched(fresh({ profile: "read -r line\n" }), /did not arrive whole[\s\S]*nothing installed/);
});

test("CUT-R11: a link, a dot name, a file that isn't text or is too large is refused before the VM is asked", () => {
  const refused = (change, pattern) => {
    const p = fresh();
    change(p.plan);
    refusedUntouched(p, pattern);
    assert.deepEqual(p.calls, []);
  };
  refused((plan) => symlinkSync("/etc/hostname", join(plan, "goals.md")), /goals\.md.*link.*nothing sent/);
  refused((plan) => symlinkSync("/etc", join(plan, "briefs", "etc")), /briefs\/etc.*link/);
  for (const name of ["cuts", "briefs"]) {
    refused((plan) => {
      rmSync(join(plan, name), { recursive: true });
      writeAll(join(dirname(plan), "elsewhere"), { "b.md": "## b\n" });
      symlinkSync(join(dirname(plan), "elsewhere"), join(plan, name));
    }, new RegExp(`${name}.*link`));
  }
  refused((plan) => writeFileSync(join(plan, "briefs", ".env"), "x\n"), /briefs\/\.env.*dot/);
  refused((plan) => writeFileSync(join(plan, "briefs", "image.md"), Buffer.from([0xff, 0xfe, 0x41])), /briefs\/image\.md.*UTF-8/);
  refused((plan) => writeFileSync(join(plan, "briefs", "nul.md"), "a\0b"), /briefs\/nul\.md.*text/);
  refused((plan) => writeFileSync(join(plan, "briefs", "big.md"), "x".repeat(256 * 1024 + 1)), /briefs\/big\.md.*256 KiB/);
  refused((plan) => Array.from({ length: 9 }, (_, index) => writeFileSync(join(plan, "briefs", `${index}.md`), "x".repeat(256 * 1024))), /2 MiB/);
  refused((plan) => spawnSync("mkfifo", [join(plan, "goals.md")]), /goals\.md.*regular file/);
  refused((plan) => mkdirSync(join(plan, "goals.md")), /goals\.md.*regular file/);
});

test("CUT-R11: the folder itself being a link, absent, or without any of the names is refused", () => {
  const p = fresh();
  const link = join(dirname(p.plan), "link");
  symlinkSync(p.plan, link);
  for (const [folder, pattern] of [[link, /link/], [`${link}/`, /link/], [join(p.home, "nowhere"), /no such folder/], [p.home, /none of roadmap\.md/]]) {
    const complained = [];
    assert.equal(runDirectorSend({}, { name: "shop" }, folder, { dryRun: false, clock: () => new Date(), say: () => {}, complain: (line) => complained.push(line), vm: p.vm }), 1, folder);
    assert.match(complained.join("\n"), pattern);
  }
  assert.deepEqual(p.calls, []);
});

test("CUT-R11: the largest folder allowed arrives as it was, and what isn't a roadmap folder's name is said, not sent", () => {
  const text = "é".repeat(128 * 1024);
  const briefs = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`briefs/${index} é's $HOME.md`, text]));
  const p = fresh({ sent: { ...SENT, ...briefs, "notes.txt": "mine\n" } });
  assert.equal(p.run(), 0, p.complained.join("\n"));
  for (const path of Object.keys(briefs)) assert.equal(readFileSync(join(p.director, path), "utf8"), text, path);
  assert.equal(existsSync(join(p.director, "notes.txt")), false);
  assert.match(p.said.join("\n"), /not sent.*notes\.txt/);
});

test("CUT-R11: a VM that isn't running, no director's folder, a linked cuts/, or a stamp already there: nothing installed", () => {
  const off = fresh({ domain: { domainState: "shut off" } });
  refusedUntouched(off, /not running/);
  assert.deepEqual(off.calls, []);
  refusedUntouched(fresh({ live: null }), /no director's folder/);
  refusedUntouched(fresh({ live: { ...LIVE, [`sent/${STAMP}/roadmap.md`]: "older\n" } }), /again/);
  const linked = fresh();
  rmSync(join(linked.director, "cuts"), { recursive: true });
  mkdirSync(join(linked.home, "elsewhere"));
  symlinkSync(join(linked.home, "elsewhere"), join(linked.director, "cuts"));
  assert.equal(linked.run(), 1);
  assert.match(linked.complained.join("\n"), /cuts.*link/);
  assert.deepEqual(readdirSync(join(linked.home, "elsewhere")), []);
});

test("CUT-R11: a file, or a link, in the director's folder where a sent path needs a folder: refused, nothing installed nor written through the link", () => {
  refusedUntouched(fresh({ sent: { "briefs/a/b/c.md": "x\n" }, live: { ...LIVE, "briefs/a": "a file\n" } }), /briefs\/a\/b\/c\.md.*in the way[\s\S]*nothing installed/);
  const p = fresh({ sent: { "goals.md": "# Other\n", "briefs/sub/c.md": "x\n" } });
  mkdirSync(join(p.home, "elsewhere"));
  symlinkSync(join(p.home, "elsewhere"), join(p.director, "briefs", "sub"));
  refusedUntouched(p, /briefs\/sub\/c\.md.*in the way[\s\S]*nothing installed/);
  assert.deepEqual(readdirSync(join(p.home, "elsewhere")), []);
});

test("CUT-R11: a connection lost on the way never says that nothing was installed", () => {
  const p = fresh();
  const lost = (...args) => {
    const before = JSON.stringify(snapshot(p.director));
    const result = p.vm.runInVm(...args);
    return JSON.stringify(snapshot(p.director)) === before ? result : { ...result, ok: false, status: 255, error: "Connection closed" };
  };
  assert.equal(p.run({ vm: { ...p.vm, runInVm: lost } }), 1);
  const said = p.complained.join("\n");
  assert.match(said, /Connection closed/);
  assert.match(said, /settings\.json/);
  assert.doesNotMatch(said, /nothing installed/);
});
