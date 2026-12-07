// The guard on tmux in tests (goals 2026-12-07, "tmux in tests"), and the check that every test uses it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { tmuxArgsRefusal, tmuxScriptRefusal, withoutTmux } from "./test-tmux.mjs";

const repo = fileURLToPath(new URL("../..", import.meta.url));
// The director's session name, built from parts so that this file holds no sample of it.
const directorSession = ["director", "nobody", "and", "sons"].join("-");

test("tmux in tests: arguments without a socket first are refused, -S and -L are accepted", () => {
  assert.match(tmuxArgsRefusal(["kill-server"]), /own socket/);
  assert.match(tmuxArgsRefusal(["has-session", "-S", "/x/sock"]), /own socket/);
  assert.match(tmuxArgsRefusal(["-S"]), /own socket/);
  assert.equal(tmuxArgsRefusal(["-S", "/x/sock", "kill-server"]), null);
  assert.equal(tmuxArgsRefusal(["-L", "nbs-test-1", "new-session", "-d", "-s", "director-shop"]), null);
});

test("tmux in tests: the live servers are refused: -L default, a socket in tmux's own folders, a relative path", () => {
  assert.match(tmuxArgsRefusal(["-L", "default", "kill-server"]), /default server/);
  assert.match(tmuxArgsRefusal(["-S", `/tmp/tmux-${process.getuid()}/default`, "kill-server"]), /live server/);
  assert.match(tmuxArgsRefusal(["-S", "relative/sock", "kill-server"]), /relative/);
  assert.equal(tmuxArgsRefusal(["-S", join(tmpdir(), "nbs-x", "sock"), "kill-server"]), null);
});

test("tmux in tests: with TMUX_TMPDIR set, the live server's folder there is refused too", () => {
  const saved = process.env.TMUX_TMPDIR;
  process.env.TMUX_TMPDIR = "/var/tmp/elsewhere";
  try {
    assert.match(tmuxArgsRefusal(["-S", `/var/tmp/elsewhere/tmux-${process.getuid()}/default`, "kill-server"]), /live server/);
    assert.match(tmuxArgsRefusal(["-S", `/tmp/tmux-${process.getuid()}/default`, "kill-server"]), /live server/);
  } finally {
    if (saved === undefined) delete process.env.TMUX_TMPDIR;
    else process.env.TMUX_TMPDIR = saved;
  }
});

test("tmux in tests: a script naming a live server is refused too", () => {
  assert.match(tmuxScriptRefusal("tmux -L default kill-server"), /default server/);
  assert.match(tmuxScriptRefusal(`tmux -S /tmp/tmux-${process.getuid()}/default kill-server`), /live server/);
});

test("tmux in tests: the director's own session is never named", () => {
  assert.match(tmuxArgsRefusal(["-L", "t", "kill-session", "-t", `=${directorSession}`]), /never touches/);
  assert.match(tmuxScriptRefusal(`tmux -S /x/sock send-keys -t ${directorSession} C-c`), /never touches/);
});

test("tmux in tests: a script is refused when any of its tmux calls has no socket", () => {
  assert.equal(tmuxScriptRefusal("tmux -S /x/sock has-session -t =director-shop && tmux -L t kill-session -t =director-shop"), null);
  assert.match(tmuxScriptRefusal("tmux -S /x/sock has-session -t =a; tmux kill-session -t =a"), /own socket/);
  assert.match(tmuxScriptRefusal("if x; then\ntmux send-keys -t =a C-c; fi"), /own socket/);
  assert.match(tmuxScriptRefusal("case \"$(tmux display-message -p)\" in esac"), /own socket/);
  assert.equal(tmuxScriptRefusal("echo no-tmux-here; ls ~/.tmux.conf"), null);
});

test("tmux in tests: TMUX and TMUX_PANE never reach the child", () => {
  assert.deepEqual(withoutTmux({ TMUX: "/tmp/tmux-1000/default,1,0", TMUX_PANE: "%0", PATH: "/bin" }), { PATH: "/bin" });
});

const testFiles = (folder) =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : testFiles(path);
    return /\.(test|integration|testhost)\.mjs$/.test(entry.name) ? [path] : [];
  });

test("tmux in tests: no test runs tmux itself; they all go through ops/lib/test-tmux.mjs", () => {
  // A direct call: a process function whose program is tmux.
  const direct = /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\(\s*["'`]tmux\b/;
  const offenders = ["ops", "kit"]
    .flatMap((folder) => testFiles(join(repo, folder)))
    .filter((path) => direct.test(readFileSync(path, "utf8")))
    .map((path) => relative(repo, path));
  assert.deepEqual(offenders, []);
});
