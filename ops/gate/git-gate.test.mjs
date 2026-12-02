import { test } from "node:test";
import assert from "node:assert/strict";
import { gateDecision } from "./git-gate.mjs";

const root = "/srv/nbs";

test("VM-R4: a push or fetch to the key's own project is handed to git-shell", () => {
  assert.deepEqual(gateDecision("git-receive-pack '/srv/nbs/shop.git'", "shop", root), { ok: true, command: "git-receive-pack '/srv/nbs/shop.git'" });
  assert.deepEqual(gateDecision("git-upload-pack '/srv/nbs/shop.git'", "shop", root), { ok: true, command: "git-upload-pack '/srv/nbs/shop.git'" });
});

test("VM-R4: unquoted paths and a trailing slash are the same repo", () => {
  assert.equal(gateDecision("git-upload-pack /srv/nbs/shop.git/", "shop", root).ok, true);
});

test("VM-R4: another project's repo is refused (HOST-D6)", () => {
  const decision = gateDecision("git-upload-pack '/srv/nbs/blog.git'", "shop", root);
  assert.equal(decision.ok, false);
  assert.match(decision.reason, /may only use \/srv\/nbs\/shop.git/);
});

test("VM-R4: paths that only look like the repo are refused", () => {
  for (const path of ["/srv/nbs/shop.git/../blog.git", "/srv/nbs//shop.git", "srv/nbs/shop.git", "~/shop.git", "/srv/nbs/shop"]) {
    assert.equal(gateDecision(`git-receive-pack '${path}'`, "shop", root).ok, false, path);
  }
});

test("VM-R4: anything but receive-pack and upload-pack is refused", () => {
  for (const request of ["git-upload-archive '/srv/nbs/shop.git'", "sh", "ls -la", "git-receive-pack '/srv/nbs/shop.git'; id", "git-receive-pack '/srv/nbs/shop.git' extra"]) {
    assert.equal(gateDecision(request, "shop", root).ok, false, request);
  }
});

test("VM-R4: no command (interactive login) is refused", () => {
  assert.match(gateDecision(undefined, "shop", root).reason, /interactive/);
  assert.match(gateDecision("", "shop", root).reason, /interactive/);
});

test("VM-R4: a key without a valid project is refused", () => {
  for (const project of [undefined, "", "../x", "Shop"]) assert.equal(gateDecision("git-upload-pack '/srv/nbs/shop.git'", project, root).ok, false, String(project));
});
