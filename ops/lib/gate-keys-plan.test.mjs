import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTHORIZED_KEYS, workspacePaths } from "./layout.mjs";
import { authorizedKeyLine } from "./vm-access-plan.mjs";
import { planRewriteGateKeys } from "./gate-keys-plan.mjs";

// WS-R7, WS-S5b: the migration's rewrite of the forced commands, from the old root to each project's mailbox.
// LAY-R8 (LAY-S5a): the old root is --from's; config.root is the new one.
const config = { hostName: "box", root: "/srv/nobody-and-sons", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const shopKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIShop nbs-shop";
const blogKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBlog nbs-blog";
const mailbox = (project) => workspacePaths(config, project).mailbox;
const old = (project, key) => authorizedKeyLine(project, "/srv/nbs", key);
const moved = (project, key) => authorizedKeyLine(project, mailbox(project), key);
const facts = (text) => ({ from: "/srv/nbs", authorizedKeys: text, sshDir: { exists: true, kind: "dir" } });

test("WS-R7: each declared project's exact old line gets its mailbox's path, same key; the file is written whole, factory's, 600", () => {
  const text = `# keep this comment\n${old("shop", shopKey)}\n${old("blog", blogKey)}\n`;
  const plan = planRewriteGateKeys(config, facts(text));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [
    { type: "replaceFile", path: AUTHORIZED_KEYS, kind: "file", owner: "factory", group: "factory", mode: 0o600, content: `# keep this comment\n${moved("shop", shopKey)}\n${moved("blog", blogKey)}\n` },
  ]);
});

test("WS-R7: lines already moved plan nothing; a mix moves only the old ones; an undeclared project's line is kept as it is", () => {
  assert.deepEqual(planRewriteGateKeys(config, facts(`${moved("shop", shopKey)}\n${moved("blog", blogKey)}\n`)).actions, []);
  const other = authorizedKeyLine("gone", "/srv/nbs", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGone nbs-gone");
  const plan = planRewriteGateKeys(config, facts(`${moved("shop", shopKey)}\n${other}\n${old("blog", blogKey)}\n`));
  assert.equal(plan.actions[0].content, `${moved("shop", shopKey)}\n${other}\n${moved("blog", blogKey)}\n`);
  assert.deepEqual(planRewriteGateKeys(config, facts("")).actions, [], "a project without a VM has no line: nothing to do");
});

test("WS-R7: any other line naming a declared project stops the run, nothing written (fix by hand)", () => {
  const cases = [
    `restrict,pty,command="git-gate shop /srv/nbs" ${shopKey}`,
    `restrict,command="git-gate shop /srv/other" ${shopKey}`,
    `restrict,command="git-gate shop /srv/nbs" ${shopKey} trailing`,
  ];
  for (const line of cases) {
    const plan = planRewriteGateKeys(config, facts(`${line}\n${old("blog", blogKey)}\n`));
    assert.match(plan.stops.join("\n"), /authorized_keys has a line for shop that is not the one authorize-vm wrote: fix it by hand, then run again/, line);
    assert.deepEqual(plan.actions, [], line);
  }
});

test("WS-R7: without the setting, a missing or unreadable file, or a .ssh that is not a folder: stops", () => {
  assert.match(planRewriteGateKeys({ ...config, layout: undefined }, facts("")).stops.join("\n"), /layout is not split in the host file: set layout: "split" there, then run migrate-layout --from <old root>/);
  assert.match(planRewriteGateKeys(config, facts(null)).stops.join("\n"), /authorized_keys is missing: run install-host first/);
  assert.match(planRewriteGateKeys(config, facts(undefined)).stops.join("\n"), /can't be read without root: run with sudo/);
  assert.match(planRewriteGateKeys(config, { ...facts(""), sshDir: { exists: true, kind: "symlink" } }).stops.join("\n"), /\.ssh is not a folder \(symlink\): check it by hand/);
});

test("WS-R7 (review): a commented-out line naming a project is kept as it is, as authorize-vm ignores it", () => {
  const comment = `# restrict,command="git-gate shop /srv/nbs" ${shopKey}`;
  const plan = planRewriteGateKeys(config, facts(`${comment}\n${old("shop", shopKey)}\n`));
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions[0].content, `${comment}\n${moved("shop", shopKey)}\n`);
});

test("WS-R7 (review): a file longer than read (factory reads it, with a limit) stops: never written back cut short", () => {
  assert.match(planRewriteGateKeys(config, { ...facts("x"), keysTooLong: true }).stops.join("\n"), /authorized_keys is longer than \d+ bytes: check it by hand/);
});

test("LAY-R8 (LAY-S5a): the old lines are those naming --from's root; without --from, or one overlapping the new root, nothing is planned", () => {
  for (const [from, reason] of [[undefined, /--from <old root> is needed/], ["/srv/nobody-and-sons", /overlaps the new root/], ["srv/nbs", /an absolute path/]]) {
    const plan = planRewriteGateKeys(config, { ...facts(`${old("shop", shopKey)}\n`), from });
    assert.match(plan.stops.join("\n"), reason, String(from));
    assert.deepEqual(plan.actions, [], String(from));
  }
  // A line naming another root than --from's is not authorize-vm's old line: it stops, never rewritten.
  const elsewhere = planRewriteGateKeys(config, { ...facts(`${old("shop", shopKey)}\n`), from: "/srv/other" });
  assert.match(elsewhere.stops.join("\n"), /a line for shop that is not the one authorize-vm wrote/);
});

test("WS-R7, LAY-R8 (test-host run of the LAY-S5a review): a file factory's .ssh hides is unreadable, never missing; a dry run without root notes it and goes through, a real run stops", () => {
  const hidden = { ...facts(null), keysFile: { unreadable: true } };
  assert.match(planRewriteGateKeys(config, hidden).stops.join("\n"), /can't be read without root: run with sudo/);
  assert.doesNotMatch(planRewriteGateKeys(config, hidden).stops.join("\n"), /is missing/);
  for (const unreadable of [facts(undefined), hidden, { ...facts(undefined), sshDir: { unreadable: true } }]) {
    const dry = planRewriteGateKeys(config, { ...unreadable, dryRun: true });
    assert.deepEqual(dry.stops, []);
    assert.deepEqual(dry.actions, []);
    assert.match(dry.notes.join("\n"), /authorized_keys can't be read without root: the forced commands' rewrite is not checked \(sudo .*rewrite-gate-keys\.mjs --from \/srv\/nbs --dry-run shows it\)/);
  }
  assert.match(planRewriteGateKeys(config, { ...facts(null), dryRun: true }).stops.join("\n"), /is missing: run install-host first/, "a file really missing still stops a dry run");
});
