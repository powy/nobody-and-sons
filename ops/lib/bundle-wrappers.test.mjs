import { test } from "node:test";
import assert from "node:assert/strict";
import { FACTORY, workspacePaths } from "./layout.mjs";
import { planDrops } from "./add-project-plan.mjs";
import { describeAction } from "./plan.mjs";
import { BUNDLE_SUDOERS, WRAPPERS, parseWrapperArgs, planBundleWrappers, sudoersContent, wrapperContent } from "./bundle-wrappers.mjs";

// PRM-S0, ADR-0015: the host side of the bundles: the paths, the two root-owned wrappers, their sudoers rule, the drops.
const config = { hostName: "box", root: "/srv/nbs", workspacesRoot: "/home/me/work", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const oldLayout = { ...config, workspacesRoot: undefined };

test("ADR-0015: the workspace names the two drop folders, their bundles and the staging repo; the old layout has none", () => {
  const paths = workspacePaths(config, "shop");
  assert.equal(paths.userDrop, "/home/me/work/shop-ws/drop");
  assert.equal(paths.mainBundle, "/home/me/work/shop-ws/drop/main.bundle");
  assert.equal(paths.factoryDrop, "/home/me/work/shop-ws/development-buffer-drop");
  assert.equal(paths.branchesBundle, "/home/me/work/shop-ws/development-buffer-drop/branches.bundle");
  assert.equal(paths.staging, "/home/me/work/shop-ws/staging.git");
  const old = workspacePaths(oldLayout, "shop");
  for (const key of ["userDrop", "mainBundle", "factoryDrop", "branchesBundle", "staging"]) assert.equal(old[key], undefined, key);
});

test("ADR-0015: each wrapper takes exactly one argument, the project, and runs the engine's script with the host's name, from /", () => {
  assert.deepEqual(Object.keys(WRAPPERS), ["/opt/nbs/bin/nbs-take-main", "/opt/nbs/bin/nbs-bundle-branches"]);
  const text = wrapperContent("/opt/nbs/bin/nbs-take-main", "box");
  assert.match(text, /^#!\/bin\/sh\n/);
  assert.match(text, /\[ "\$#" -eq 1 \] \|\| /);
  assert.match(text, /\ncd \/ \|\| exit 1\n/);
  assert.match(text, /\nexec \/opt\/nbs\/node\/bin\/node \/opt\/nbs\/engine\/ops\/factory-take-main\.mjs 'box' "\$1"\n$/);
  assert.match(wrapperContent("/opt/nbs/bin/nbs-bundle-branches", "box"), /ops\/factory-bundle-branches\.mjs 'box' "\$1"\n$/);
});

test("ADR-0015: the sudoers rule lets the user run the two wrappers as factory, with their password, nothing else", () => {
  const text = sudoersContent("me");
  assert.match(text, /^me ALL=\(factory\) \/opt\/nbs\/bin\/nbs-take-main, \/opt\/nbs\/bin\/nbs-bundle-branches$/m);
  assert.doesNotMatch(text, /NOPASSWD|SETENV|ALL\s*$/m);
  assert.equal(BUNDLE_SUDOERS, "/etc/sudoers.d/60-nbs-bundles");
});

test("PRM-S0: install-host installs the wrappers (root, 755) and the sudoers rule (checked by visudo) for the workspaces root's owner", () => {
  const facts = { workspacesOwner: "me", wrappers: {}, sudoers: null, visudo: true };
  const plan = planBundleWrappers(config, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(
    plan.actions.map(({ type, path, owner, group, mode }) => ({ type, path, owner, group, mode })),
    [
      { type: "createFile", path: "/opt/nbs/bin/nbs-take-main", owner: "root", group: "root", mode: 0o755 },
      { type: "createFile", path: "/opt/nbs/bin/nbs-bundle-branches", owner: "root", group: "root", mode: 0o755 },
      { type: "installSudoers", path: BUNDLE_SUDOERS, owner: undefined, group: undefined, mode: undefined },
    ],
  );
  assert.equal(plan.actions[2].content, sudoersContent("me"));
  assert.match(describeAction(plan.actions[2]), /checked by visudo -c/);
  const installed = { workspacesOwner: "me", wrappers: Object.fromEntries(Object.keys(WRAPPERS).map((path) => [path, wrapperContent(path, "box")])), sudoers: sudoersContent("me"), visudo: true };
  assert.deepEqual(planBundleWrappers(config, installed), { stops: [], actions: [], notes: [] });
  const changed = planBundleWrappers(config, { ...installed, wrappers: { ...installed.wrappers, "/opt/nbs/bin/nbs-take-main": "old" }, sudoers: "old" });
  assert.deepEqual(changed.actions.map((action) => action.type), ["replaceFile", "installSudoers"]);
});

test("PRM-S0: without the setting nothing; an owner that can't be named in sudoers, or no visudo, plans no rule and says why", () => {
  assert.deepEqual(planBundleWrappers(oldLayout, { workspacesOwner: "me", wrappers: {}, sudoers: null, visudo: true }), { stops: [], actions: [], notes: [] });
  for (const owner of [null, "root", "Bad Name"]) {
    const plan = planBundleWrappers(config, { workspacesOwner: owner, wrappers: {}, sudoers: null, visudo: true });
    assert.equal(plan.actions.some((action) => action.type === "installSudoers"), false, String(owner));
    assert.match(plan.notes.join("\n"), /sudoers rule for the bundle wrappers/, String(owner));
  }
  assert.match(planBundleWrappers(config, { workspacesOwner: "me", wrappers: {}, sudoers: null, visudo: false }).stops.join("\n"), /visudo/);
});

test("ADR-0015: a wrapper's arguments: this host, then one declared project of the gate's pattern, with the setting", () => {
  assert.deepEqual(parseWrapperArgs(["box", "shop"], config), { ok: true, project: "shop" });
  const refused = [
    [["box"], config],
    [["box", "shop", "extra"], config],
    [["other", "shop"], config],
    [["box", "Shop"], config],
    [["box", "../shop"], config],
    [["box", "nope"], config],
    [["box", "shop"], oldLayout],
  ];
  for (const [args, conf] of refused) assert.equal(parseWrapperArgs(args, conf).ok, false, JSON.stringify(args));
});

test("ADR-0015, PRM-S0: add-project makes the two drops: factory's (factory, 750) and the user's (the user's, group factory, 750)", () => {
  const paths = workspacePaths(config, "shop");
  const facts = { owner: { owner: "me", group: "me" }, paths: {} };
  const plan = planDrops(config, paths, facts);
  assert.deepEqual(plan.actions, [
    { type: "createDir", path: paths.factoryDrop, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 },
    { type: "createDir", path: paths.userDrop, kind: "dir", owner: "me", group: FACTORY, mode: 0o750 },
  ]);
  const done = { owner: facts.owner, paths: { [paths.factoryDrop]: { exists: true, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 }, [paths.userDrop]: { exists: true, kind: "dir", owner: "me", group: FACTORY, mode: 0o750 } } };
  assert.deepEqual(planDrops(config, paths, done).actions, []);
  assert.deepEqual(planDrops(oldLayout, workspacePaths(oldLayout, "shop"), facts), { stops: [], actions: [], notes: [] });
});
