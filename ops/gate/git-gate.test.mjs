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

// ---- WS-R7, WS-S3a: the forced command carries the mailbox's exact path; a root (no .git) is the old layout ----
const mailbox = "/home/me/work/shop-ws/development-buffer.git";

test("WS-R7: with the mailbox's path as argument, exactly that repo is allowed", () => {
  assert.deepEqual(gateDecision(`git-receive-pack '${mailbox}'`, "shop", mailbox), { ok: true, command: `git-receive-pack '${mailbox}'` });
  assert.deepEqual(gateDecision(`git-upload-pack ${mailbox}/`, "shop", mailbox), { ok: true, command: `git-upload-pack '${mailbox}'` });
});

test("WS-R7: with the mailbox's path, the old layout's repo and any other path are refused", () => {
  for (const request of ["git-receive-pack '/srv/nbs/shop.git'", "git-receive-pack '/home/me/work/blog-ws/development-buffer.git'", `git-receive-pack '${mailbox}/../../blog-ws/development-buffer.git'`]) {
    assert.equal(gateDecision(request, "shop", mailbox).ok, false, request);
  }
});

test("WS-R7: an argument not ending in .git is still the old layout's root (existing lines keep working until WS-S6)", () => {
  assert.deepEqual(gateDecision("git-receive-pack '/srv/nbs/shop.git'", "shop", "/srv/nbs"), { ok: true, command: "git-receive-pack '/srv/nbs/shop.git'" });
  assert.equal(gateDecision(`git-receive-pack '${mailbox}'`, "shop", "/srv/nbs").ok, false);
});

test("WS-R7: with the mailbox's path, look-alike paths are refused", () => {
  for (const path of [`${mailbox}x`, `${mailbox}.evil`, `/${mailbox}`, "shop-ws/development-buffer.git", `~${mailbox}`, mailbox.replace(".git", ""), mailbox.replace("/shop-ws/", "/shop-ws//")]) {
    assert.equal(gateDecision(`git-receive-pack '${path}'`, "shop", mailbox).ok, false, path);
  }
});

test("WS-R7: a .git argument that is not an absolute path of plain segments is refused, whatever the request", () => {
  for (const argument of ["relative.git", "/a/../b.git", "/a//b.git", "/a/./b.git", "/a b/c.git"]) {
    const decision = gateDecision(`git-receive-pack '${argument}'`, "shop", argument);
    assert.equal(decision.ok, false, argument);
  }
});

test("WS-R7: an invalid project is refused in the new form too", () => {
  assert.equal(gateDecision(`git-receive-pack '${mailbox}'`, "../x", mailbox).ok, false);
});
