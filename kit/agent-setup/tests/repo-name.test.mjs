import { test } from "node:test";
import assert from "node:assert/strict";
import { repoNameFrom } from "../core/bin/repo-name.mjs";

const name = (originUrl, commonDir = null, cwd = "/somewhere/else") => repoNameFrom({ originUrl, commonDir, cwd });

test("the origin URL names the repo, whatever its form", () => {
  for (const url of [
    "https://github.com/powy/nobody-and-sons.git",
    "https://github.com/powy/nobody-and-sons",
    "https://github.com/powy/nobody-and-sons/",
    "git@github.com:powy/nobody-and-sons.git",
    "ssh://factory@host/srv/nbs/repos/nobody-and-sons.git",
    "/srv/nbs/repos/nobody-and-sons.git",
    "C:\\repos\\nobody-and-sons.git",
  ]) {
    assert.equal(name(url, "/scald/projects/nobody-and-sons/factory/.git"), "nobody-and-sons", url);
  }
});

test("the origin URL wins over the checkout's folder name (main checkout or worktree)", () => {
  assert.equal(name("git@github.com:o/shop.git", "/work/factory/.git", "/work/worktrees/fix-x"), "shop");
});

test("without origin, the main checkout's folder names the repo, also from a worktree", () => {
  assert.equal(name(null, "/work/shop/.git", "/work/worktrees/fix-x/src"), "shop");
  assert.equal(name("", "/work/shop/.git", "/work/shop"), "shop");
});

test("without origin, a bare repo is named after its folder without .git", () => {
  assert.equal(name(null, "/srv/nbs/repos/shop.git"), "shop");
});

test("outside a repo, the current folder names it (as before)", () => {
  assert.equal(name(null, null, "/home/me/code"), "code");
});

test("a name of . or .. is never used: it would escape the logs folder", () => {
  assert.equal(name("..", "/work/shop/.git"), "shop");
  assert.equal(name(".", null, "/work/shop"), "shop");
});
