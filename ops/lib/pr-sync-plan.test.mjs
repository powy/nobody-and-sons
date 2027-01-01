import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { bundleWords, mainBundleWords, remoteMainSha, syncDryRunLines, takeWords, trackingRefusal } from "./pr-sync-plan.mjs";

// PRM-S2: nbs pr <project> --sync (PRM-R3, R9).
const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }] };

test("PRM-R3: nbs pr <project> --sync takes no branch; without --sync a branch is required", () => {
  const parsed = parseCommandLine(["pr", "shop", "--sync", "--dry-run"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "pr");
  assert.equal(parsed.target, "shop");
  assert.equal(parsed.sync, true);
  assert.equal(parsed.branch, undefined);
  assert.equal(parsed.dryRun, true);
  assert.match(parseCommandLine(["pr", "shop", "feat/x", "--sync"]).error, /--sync/);
  assert.match(parseCommandLine(["pr", "shop"]).error, /branch/);
  assert.match(parseCommandLine(["start", "shop", "--sync"]).error, /--sync/);
  assert.equal(parseCommandLine(["pr", "shop", "feat/x"]).sync, false);
});

test("PRM-R3: origin/main must be what GitHub says main is; otherwise the sync stops, saying both", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  assert.equal(trackingRefusal(a, a), null);
  assert.match(trackingRefusal(a, b), new RegExp(`${a}.*${b}|${b}.*${a}`));
  assert.match(trackingRefusal(null, b), /origin\/main/);
  assert.match(trackingRefusal(a, null), /GitHub/);
});

test("PRM-R9: the dry run lists every command in order: fetch, check, bundle, then factory's take (printed before it runs)", () => {
  const text = syncDryRunLines(config, "shop").join("\n");
  const order = [
    "cd /home/me/work/projects/shop-ws/shop",
    "git fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main",
    "git ls-remote origin refs/heads/main",
    "git bundle create /home/me/work/exchange/shop/to-vm/main.bundle",
    "refs/remotes/origin/main",
    "sudo -u factory /opt/nbs/bin/nbs-take-main shop",
  ];
  let at = -1;
  for (const part of order) {
    const found = text.indexOf(part, at + 1);
    assert.ok(found > at, `${part} after the previous step`);
    at = found;
  }
  assert.doesNotMatch(text, /push|--force/);
});

test("PRM-R3: the take's words, one function for the dry run and the real run", () => {
  assert.deepEqual(takeWords("shop"), ["sudo", "-u", "factory", "/opt/nbs/bin/nbs-take-main", "shop"]);
});

test("SND-R2: the bundle's words; for a form that asks no question, sudo never asks a password", () => {
  assert.deepEqual(bundleWords("shop"), ["sudo", "-u", "factory", "/opt/nbs/bin/nbs-bundle-branches", "shop"]);
  assert.deepEqual(bundleWords("shop", { unattended: true }), ["sudo", "-n", "-u", "factory", "/opt/nbs/bin/nbs-bundle-branches", "shop"]);
});

test("review: only the exact refs/heads/main line of ls-remote counts", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  assert.equal(remoteMainSha(`${b}\trefs/heads/a/refs/heads/main\n${a}\trefs/heads/main\n`), a);
  assert.equal(remoteMainSha(`${b}\trefs/heads/x/refs/heads/main\n`), null);
  assert.equal(remoteMainSha(""), null);
});

test("review: the bundle carries only what is new when the mailbox's main is known", () => {
  assert.deepEqual(mainBundleWords("/d/main.bundle.new", "t", null), ["git", "bundle", "create", "--quiet", "/d/main.bundle.new", "refs/remotes/origin/main"]);
  assert.deepEqual(mainBundleWords("/d/main.bundle.new", "t", "k".repeat(40)).at(-1), `^${"k".repeat(40)}`);
});
