import { test } from "node:test";
import assert from "node:assert/strict";
import { WRAPPER_MARK, planPrePushInstall, wrapperText } from "./pre-push-install.mjs";

// The checkout's pre-push guard, installed from main (risk review of the guard: never linked into the working tree).
const base = { hooksDir: "/c/.git/hooks", gitDir: "/c/.git", hookSource: "// guard\n", wrapper: { kind: "none" }, installedHook: null, nodePath: "/usr/bin/node" };

test("pre-push install: a first install writes the guard from main, then its wrapper (executable)", () => {
  const plan = planPrePushInstall(base);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.actions.map((action) => [action.path, action.mode]), [["/c/.git/hooks/pre-push.mjs", 0o644], ["/c/.git/hooks/pre-push", 0o755]]);
  assert.equal(plan.actions[0].content, "// guard\n");
  assert.equal(plan.actions[1].content, wrapperText("/usr/bin/node"));
});

test("pre-push install: idempotent; a changed guard on main or a wrapper not executable is written again", () => {
  const installed = { ...base, wrapper: { kind: "file", text: wrapperText("/usr/bin/node"), executable: true }, installedHook: "// guard\n" };
  assert.deepEqual(planPrePushInstall(installed).actions, []);
  assert.deepEqual(planPrePushInstall({ ...installed, hookSource: "// guard v2\n" }).actions.map((action) => action.path), ["/c/.git/hooks/pre-push.mjs"]);
  assert.deepEqual(planPrePushInstall({ ...installed, wrapper: { ...installed.wrapper, executable: false } }).actions.map((action) => action.path), ["/c/.git/hooks/pre-push"]);
});

test("pre-push install: refuses, changing nothing, when main has no guard or a pre-push hook isn't the factory's", () => {
  assert.match(planPrePushInstall({ ...base, hookSource: null }).error, /main has no ops\/hooks\/pre-push\.mjs/);
  for (const wrapper of [{ kind: "other" }, { kind: "file", text: "#!/bin/sh\nexit 0\n", executable: true }]) {
    const plan = planPrePushInstall({ ...base, wrapper });
    assert.equal(plan.ok, false);
    assert.match(plan.error, /isn't the factory's guard: move it aside/);
  }
});

test("pre-push install review: a hooks folder outside the checkout's Git folder (a shared core.hooksPath) is refused", () => {
  const plan = planPrePushInstall({ ...base, hooksDir: "/home/u/.githooks" });
  assert.equal(plan.ok, false);
  assert.match(plan.error, /outside this checkout's \/c\/\.git: other repos may use it/);
  assert.equal(planPrePushInstall({ ...base, hooksDir: "/c/.git-other/hooks" }).ok, false);
});

test("pre-push install: the wrapper runs the installing Node, else node on PATH, else refuses the push", () => {
  const text = wrapperText("/opt/node's/bin/node");
  assert.ok(text.startsWith("#!/bin/sh\n"));
  assert.ok(text.includes(WRAPPER_MARK));
  assert.match(text, /if \[ -x '\/opt\/node'\\''s\/bin\/node' \]; then exec '\/opt\/node'\\''s\/bin\/node' "\$hook" "\$@"; fi/);
  assert.match(text, /command -v node .* exec node "\$hook" "\$@"/);
  assert.match(text, /the push is refused" >&2\nexit 1\n$/);
});
