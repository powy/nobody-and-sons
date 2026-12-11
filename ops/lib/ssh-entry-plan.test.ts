import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPlan } from "./plan.mjs";
import { ENTRY_INCLUDE, entryFileName, hasOwnBlock, includeState, planSshEntry } from "./ssh-entry-plan.ts";

const ENTRY = "Host nbs-shop\n  HostName 192.0.2.10\n  User agent\n  UserKnownHostsFile /pool/nbs-shop.known_hosts\n  ForwardAgent no\n";
const STAMP = "20261208T2300Z";

/** An observed ~/.ssh: a folder, a config file, config.d and no entry yet, unless told otherwise. */
const observed = (overrides = {}) => ({
  sshDir: { kind: "dir" },
  config: { kind: "file", text: "Host github.com\n  User git\n", mode: 0o644 },
  configDir: { kind: "dir", mode: 0o700 },
  entry: { kind: "missing" },
  ...overrides,
});
const plan = (facts: ReturnType<typeof observed>, entryText: string | null = ENTRY) => planSshEntry({ project: "shop", entryText, observed: facts, stamp: STAMP });
const types = (result: ReturnType<typeof plan>) => result.actions.map((action) => action.type);

test("VM-R16: the entry's file and the include line", () => {
  assert.equal(entryFileName("shop"), "nbs-shop");
  assert.equal(ENTRY_INCLUDE, "Include config.d/nbs-*");
});

test("VM-R16: the include is present only before the first Host or Match, in any case or = form", () => {
  assert.equal(includeState("Include config.d/nbs-*\nHost x\n"), "present");
  assert.equal(includeState("# mine\nServerAliveInterval 30\n  include   config.d/nbs-*\nHost x\n"), "present");
  assert.equal(includeState("INCLUDE=config.d/nbs-*\n"), "present");
  assert.equal(includeState("Host x\n  Include config.d/nbs-*\n"), "inBlock");
  assert.equal(includeState("Match host y\n  Include config.d/nbs-*\n"), "inBlock");
  assert.equal(includeState("Include config.d/*\nHost x\n"), "absent", "another glob is not ours");
  assert.equal(includeState(""), "absent");
});

test("VM-R16: a hand-written block names the VM literally; Host= and any case count, a pattern doesn't", () => {
  assert.equal(hasOwnBlock("Host nbs-shop\n  User agent\n", "nbs-shop"), true);
  assert.equal(hasOwnBlock("host=nbs-shop\n", "nbs-shop"), true);
  assert.equal(hasOwnBlock("Host other nbs-shop\n", "nbs-shop"), true);
  assert.equal(hasOwnBlock("Host *\n  User me\n", "nbs-shop"), false);
  assert.equal(hasOwnBlock("Host nbs-*\n", "nbs-shop"), false);
  assert.equal(hasOwnBlock("Host nbs-shop2\n", "nbs-shop"), false);
  assert.equal(hasOwnBlock("# Host nbs-shop\n", "nbs-shop"), false);
});

test("VM-R16: first run: config.d's entry written, then the config backed up and rewritten with the include first, its mode kept", () => {
  const result = plan(observed({ configDir: { kind: "missing" } }));
  assert.deepEqual(types(result), ["sshMakeDir", "sshWriteEntry", "sshBackupConfig", "sshWriteConfig"]);
  assert.deepEqual(result.actions[0], { type: "sshMakeDir", name: "config.d", mode: 0o700, description: result.actions[0].description });
  assert.equal(result.actions[1].name, "nbs-shop");
  assert.equal(result.actions[1].text, ENTRY);
  assert.equal(result.actions[1].temporary, ".nbs-shop.tmp", "outside the include's glob");
  assert.equal(result.actions[2].to, `config.bak-${STAMP}`);
  assert.equal(result.actions[3].text, "Include config.d/nbs-*\nHost github.com\n  User git\n");
  assert.equal(result.actions[3].mode, 0o644);
  assert.ok(result.actions.every((action) => action.description));
});

test("VM-R16: a missing ~/.ssh/config is created, 600, with the include alone: no backup", () => {
  const result = plan(observed({ config: { kind: "missing" } }));
  assert.deepEqual(types(result), ["sshWriteEntry", "sshWriteConfig"]);
  assert.equal(result.actions[1].text, "Include config.d/nbs-*\n");
  assert.equal(result.actions[1].mode, 0o600);
});

test("VM-R16: a second run plans nothing: same entry, include present", () => {
  const result = plan(observed({ config: { kind: "file", text: "Include config.d/nbs-*\nHost github.com\n", mode: 0o600 }, entry: { kind: "file", text: ENTRY } }));
  assert.deepEqual(result.actions, []);
  assert.doesNotMatch(result.notes.join("\n"), /dotfiles/, "no dotfiles note when nothing is added");
});

test("VM-R16: a new lease address rewrites the entry only", () => {
  const result = plan(observed({ config: { kind: "file", text: "Include config.d/nbs-*\n", mode: 0o600 }, entry: { kind: "file", text: ENTRY.replace("192.0.2.10", "192.0.2.99") } }));
  assert.deepEqual(types(result), ["sshWriteEntry"]);
});

test("VM-R16: an include found only inside a block: nothing added, a note says to move it up", () => {
  const result = plan(observed({ config: { kind: "file", text: "Host x\n  Include config.d/nbs-*\n", mode: 0o600 } }));
  assert.deepEqual(types(result), ["sshWriteEntry"]);
  assert.match(result.notes.join("\n"), /inside a Host or Match block.*before/s);
});

test("VM-R16, VM-Q10: a hand-written block for the VM: nothing written in ~/.ssh, a note says to remove it", () => {
  const result = plan(observed({ config: { kind: "file", text: "Host nbs-shop\n  HostName 192.0.2.10\n", mode: 0o600 } }));
  assert.deepEqual(result.actions, []);
  assert.match(result.notes.join("\n"), /your own Host nbs-shop block.*remove/s);
});

test("VM-R16: a link in place of the config, config.d or the entry: nothing written, the entry and the line printed", () => {
  for (const facts of [observed({ config: { kind: "link" } }), observed({ configDir: { kind: "link" } }), observed({ entry: { kind: "link" } }), observed({ sshDir: { kind: "link" } })]) {
    const result = plan(facts);
    assert.deepEqual(result.actions, [], JSON.stringify(facts));
    const notes = result.notes.join("\n");
    assert.match(notes, /link/);
    assert.ok(notes.includes(ENTRY.trim()), "the entry, to add by hand");
    assert.ok(notes.includes("Include config.d/nbs-*"), "the line, to add by hand");
  }
});

test("VM-R16: something other than a file or folder in their place (or no ~/.ssh): nothing written, said", () => {
  for (const facts of [observed({ config: { kind: "other" } }), observed({ configDir: { kind: "other" } }), observed({ entry: { kind: "other" } }), observed({ sshDir: { kind: "missing" } })]) {
    const result = plan(facts);
    assert.deepEqual(result.actions, [], JSON.stringify(facts));
    assert.ok(result.notes.length > 0);
  }
});

test("VM-R16: config.d with a looser mode is left as it is, with a note (the user's folder)", () => {
  const result = plan(observed({ configDir: { kind: "dir", mode: 0o755 } }));
  assert.ok(!types(result).includes("sshMakeDir"));
  assert.ok(types(result).includes("sshWriteEntry"), "the note never stops the step");
  assert.match(result.notes.join("\n"), /config\.d.*755/);
});

test("VM-R16: no address (the VM shut off, or no lease yet): nothing written, said", () => {
  const result = plan(observed(), null);
  assert.deepEqual(result.actions, []);
  assert.match(result.notes.join("\n"), /no address/);
});

test("VM-R16: when the line is added, a note says dotfiles managing ~/.ssh/config may drop it", () => {
  const result = plan(observed());
  assert.match(result.notes.join("\n"), /dotfiles.*source/s);
});

test("VM-R16: the shared plan printer describes every action of the step (create-vm prints it)", () => {
  const result = plan(observed({ configDir: { kind: "missing" } }));
  const text = formatPlan("SSH entry", { stops: [], ...result });
  for (const action of result.actions) assert.ok(text.includes(action.description), action.type);
});

test("VM-R16 (review): quoted or ~/.ssh/ spellings of the include count as present", () => {
  assert.equal(includeState('Include "config.d/nbs-*"\nHost x\n'), "present");
  assert.equal(includeState("Include ~/.ssh/config.d/nbs-*\n"), "present");
  assert.equal(includeState("Include other/* config.d/nbs-*\n"), "present");
  assert.equal(includeState("Include config.d/*\n"), "absent");
});

test("VM-Q10 (review): a quoted Host or a Match host naming the VM is the user's own block", () => {
  assert.equal(hasOwnBlock('Host "nbs-shop"\n', "nbs-shop"), true);
  assert.equal(hasOwnBlock("Match host nbs-shop\n  User me\n", "nbs-shop"), true);
  assert.equal(hasOwnBlock("Match user me host a,nbs-shop\n", "nbs-shop"), true);
  assert.equal(hasOwnBlock("Match host nbs-*\n", "nbs-shop"), false);
  assert.equal(hasOwnBlock("Match user nbs-shop\n", "nbs-shop"), false);
});

test("VM-R16 (review): a config already backed up with the same bytes is not copied again", () => {
  const result = plan(observed({ config: { kind: "file", text: "Host github.com\n", mode: 0o600, backedUp: true } }));
  assert.ok(!types(result).includes("sshBackupConfig"));
  assert.ok(types(result).includes("sshWriteConfig"));
});

test("VM-R16 (review): an unreadable ~/.ssh, a hard-linked or non-UTF-8 config: nothing written, the entry to add by hand", () => {
  const cases = [
    { ...observed(), error: "EACCES" },
    observed({ config: { kind: "hardlinked" } }),
    observed({ config: { kind: "not-utf8" } }),
    observed({ entry: { kind: "hardlinked" } }),
  ];
  for (const facts of cases) {
    const result = plan(facts);
    assert.deepEqual(result.actions, [], JSON.stringify(facts));
    assert.match(result.notes.join("\n"), /nothing written.*Host nbs-shop/s);
  }
});
