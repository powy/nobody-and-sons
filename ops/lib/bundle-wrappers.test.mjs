import { test } from "node:test";
import assert from "node:assert/strict";
import { FACTORY, workspacePaths } from "./layout.mjs";
import { planDrops } from "./add-project-plan.mjs";
import { describeAction } from "./plan.mjs";
import { BUNDLE_SUDOERS, WRAPPERS, parseWrapperArgs, planBundleWrappers, sudoersContent, sudoersMainNotes, wrapperContent } from "./bundle-wrappers.mjs";

// PRM-S0, ADR-0015: the host side of the bundles: the paths, the two root-owned wrappers, their sudoers rule, the drops.
const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }, { name: "blog" }] };
const oldLayout = { ...config, layout: undefined };

test("ADR-0015: the workspace names the two drop folders, their bundles and the staging repo; the old layout has none", () => {
  const paths = workspacePaths(config, "shop");
  assert.equal(paths.userDrop, "/home/me/work/exchange/shop/to-vm");
  assert.equal(paths.mainBundle, "/home/me/work/exchange/shop/to-vm/main.bundle");
  assert.equal(paths.factoryDrop, "/home/me/work/exchange/shop/from-vm");
  assert.equal(paths.branchesBundle, "/home/me/work/exchange/shop/from-vm/branches.bundle");
  assert.equal(paths.staging, "/home/me/work/projects/shop-ws/staging.git");
  const old = workspacePaths(oldLayout, "shop");
  for (const key of ["userDrop", "mainBundle", "factoryDrop", "branchesBundle", "staging"]) assert.equal(old[key], undefined, key);
});

test("ADR-0015: each wrapper takes exactly one argument, the project, and runs the engine's script with the host's name, from /, in an empty environment", () => {
  assert.deepEqual(Object.keys(WRAPPERS), ["/opt/nbs/bin/nbs-take-main", "/opt/nbs/bin/nbs-bundle-branches", "/opt/nbs/bin/nbs-retire-merged"]);
  const text = wrapperContent("/opt/nbs/bin/nbs-take-main", "box");
  assert.match(text, /^#!\/bin\/sh\n/);
  assert.match(text, /\[ "\$#" -eq 1 \] \|\| /);
  assert.match(text, /\ncd \/ \|\| exit 1\n/);
  assert.match(text, /\nexec \/usr\/bin\/env -i PATH=\/usr\/bin:\/bin HOME=\/var\/lib\/factory \/opt\/nbs\/node\/bin\/node \/opt\/nbs\/engine\/ops\/factory-take-main\.mjs 'box' "\$1"\n$/);
  assert.match(wrapperContent("/opt/nbs/bin/nbs-bundle-branches", "box"), /ops\/factory-bundle-branches\.mjs 'box' "\$1"\n$/);
  assert.match(wrapperContent("/opt/nbs/bin/nbs-retire-merged", "box"), /ops\/factory-retire-merged\.mjs 'box' "\$1"\n$/);
  for (const bad of ["Box", "b'x", "", "-x"]) assert.throws(() => wrapperContent("/opt/nbs/bin/nbs-take-main", bad), /host/, bad);
});

test("ADR-0015, FLW-R2, ADR-0025, FLW-R15: the sudoers file holds exactly one rule: the user runs the three wrappers as factory, without a password", () => {
  const rules = sudoersContent("me").split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  assert.deepEqual(rules, ["me ALL=(factory) NOPASSWD: /opt/nbs/bin/nbs-take-main, /opt/nbs/bin/nbs-bundle-branches, /opt/nbs/bin/nbs-retire-merged"]);
  assert.doesNotMatch(sudoersContent("me"), /with their password/, "the comment says what the rule does");
  assert.doesNotMatch(sudoersContent("me"), /^\s*[#@]include/m, "#include is a directive for sudo, not a comment");
  assert.equal(BUNDLE_SUDOERS, "/etc/sudoers.d/60-nbs-bundles");
});

const root = (text, mode = 0o755) => ({ text, owner: "root", group: "root", mode });
const installed = () => ({
  workspacesOwner: "me",
  visudo: true,
  binDir: { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 },
  wrappers: Object.fromEntries(Object.keys(WRAPPERS).map((path) => [path, root(wrapperContent(path, "box"))])),
  sudoers: root(sudoersContent("me"), 0o440),
});

test("PRM-S0: install-host makes /opt/nbs/bin, the wrappers (root, 755) and the sudoers rule (root, 440, checked by visudo) for the workspaces root's owner", () => {
  const plan = planBundleWrappers(config, { workspacesOwner: "me", visudo: true, binDir: { exists: false }, wrappers: {}, sudoers: null });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(
    plan.actions.map(({ type, path, owner, group, mode }) => ({ type, path, owner, group, mode })),
    [
      { type: "createDir", path: "/opt/nbs/bin", owner: "root", group: "root", mode: 0o755 },
      { type: "createFile", path: "/opt/nbs/bin/nbs-take-main", owner: "root", group: "root", mode: 0o755 },
      { type: "createFile", path: "/opt/nbs/bin/nbs-bundle-branches", owner: "root", group: "root", mode: 0o755 },
      { type: "createFile", path: "/opt/nbs/bin/nbs-retire-merged", owner: "root", group: "root", mode: 0o755 },
      { type: "installSudoers", path: BUNDLE_SUDOERS, owner: "root", group: "root", mode: 0o440 },
    ],
  );
  assert.equal(plan.actions[4].content, sudoersContent("me"));
  assert.match(describeAction(plan.actions[4]), /checked by visudo -c/);
  assert.deepEqual(planBundleWrappers(config, installed()), { stops: [], actions: [], notes: [] });
});

test("PRM-S0: a changed text is replaced; a wrapper, the rule or /opt/nbs/bin with another owner or mode is put back", () => {
  const facts = installed();
  const changed = planBundleWrappers(config, { ...facts, wrappers: { ...facts.wrappers, "/opt/nbs/bin/nbs-take-main": root("old") }, sudoers: root("old", 0o440) });
  assert.deepEqual(changed.actions.map((action) => [action.type, action.path]), [["replaceFile", "/opt/nbs/bin/nbs-take-main"], ["installSudoers", BUNDLE_SUDOERS]]);
  const drift = planBundleWrappers(config, {
    ...facts,
    binDir: { ...facts.binDir, mode: 0o777 },
    wrappers: { ...facts.wrappers, "/opt/nbs/bin/nbs-bundle-branches": { ...root(wrapperContent("/opt/nbs/bin/nbs-bundle-branches", "box")), owner: "me", mode: 0o775 } },
    sudoers: { ...root(sudoersContent("me"), 0o640) },
  });
  assert.deepEqual(
    drift.actions.map(({ type, path, owner, group, mode }) => ({ type, path, owner, group, mode })),
    [
      { type: "fixOwnerMode", path: "/opt/nbs/bin", owner: "root", group: "root", mode: 0o755 },
      { type: "fixOwnerMode", path: "/opt/nbs/bin/nbs-bundle-branches", owner: "root", group: "root", mode: 0o755 },
      { type: "fixOwnerMode", path: BUNDLE_SUDOERS, owner: "root", group: "root", mode: 0o440 },
    ],
  );
});

test("PRM-S0: without the setting nothing; an owner that can't be named in sudoers, or no visudo, plans no rule and says why", () => {
  assert.deepEqual(planBundleWrappers(oldLayout, { ...installed(), wrappers: {}, sudoers: null }), { stops: [], actions: [], notes: [] });
  for (const owner of [null, "root", "Bad Name"]) {
    const plan = planBundleWrappers(config, { ...installed(), workspacesOwner: owner, sudoers: null });
    assert.equal(plan.actions.some((action) => action.type === "installSudoers"), false, String(owner));
    assert.match(plan.notes.join("\n"), /sudoers rule for the bundle wrappers/, String(owner));
  }
  assert.match(planBundleWrappers(config, { ...installed(), visudo: false }).stops.join("\n"), /visudo/);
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

test("HRLY-D4: a wrapper's undeclared project names the installed engine's host file and nbs factory update", () => {
  const { error } = parseWrapperArgs(["box", "nope"], config);
  assert.match(error, /nope is not declared in the installed engine's host file \(\/opt\/nbs\/engine\/config\/hosts\/box\.json\)/);
  assert.match(error, /nbs factory update/);
});

test("ADR-0015, PRM-S0: add-project makes the two drops: factory's (made by factory, 2750: review of LAY-S2) and the user's (the user's, group factory, 2750)", () => {
  const paths = workspacePaths(config, "shop");
  const facts = { owner: { owner: "me", group: "me" }, paths: {} };
  const plan = planDrops(config, paths, facts);
  assert.deepEqual(plan.actions, [
    { type: "makeDirAsFactory", path: paths.factoryDrop, mode: 0o2750 },
    { type: "createDir", path: paths.userDrop, kind: "dir", owner: "me", group: FACTORY, mode: 0o2750 },
  ]);
  const done = { owner: facts.owner, paths: { [paths.factoryDrop]: { exists: true, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o2750 }, [paths.userDrop]: { exists: true, kind: "dir", owner: "me", group: FACTORY, mode: 0o2750 } } };
  assert.deepEqual(planDrops(config, paths, done).actions, []);
  assert.deepEqual(planDrops(oldLayout, workspacePaths(oldLayout, "shop"), facts), { stops: [], actions: [], notes: [] });
});

test("review, PRM-S0: the rule is removed when the setting goes or the owner can't be named; never left for a former owner", () => {
  assert.deepEqual(planBundleWrappers(oldLayout, installed()).actions, [{ type: "removeFile", path: BUNDLE_SUDOERS }]);
  assert.deepEqual(planBundleWrappers(oldLayout, { ...installed(), sudoers: null }).actions, []);
  assert.deepEqual(
    planBundleWrappers(config, { ...installed(), workspacesOwner: "root" }).actions.map((action) => [action.type, action.path]),
    [["removeFile", BUNDLE_SUDOERS]],
  );
});

test("review, ADR-0013: a sudoers that ignores /etc/sudoers.d or asks for the target's password is said; a usual one says nothing", () => {
  const debian = "Defaults\tenv_reset\nroot\tALL=(ALL:ALL) ALL\n@includedir /etc/sudoers.d\n";
  assert.deepEqual(sudoersMainNotes(debian), []);
  assert.deepEqual(sudoersMainNotes("root ALL=(ALL) ALL\n#includedir /etc/sudoers.d\n"), []);
  assert.deepEqual(sudoersMainNotes(undefined), []);
  assert.match(sudoersMainNotes("root ALL=(ALL) ALL\n# @includedir /etc/sudoers.d\n").join("\n"), /does not read \/etc\/sudoers\.d/);
  assert.match(sudoersMainNotes(`Defaults targetpw\n${debian}`).join("\n"), /target account's password/);
  assert.deepEqual(sudoersMainNotes(`Defaults !targetpw\n${debian}`), []);
  assert.match(planBundleWrappers(config, { ...installed(), sudoersMain: "root ALL=(ALL) ALL\n" }).notes.join("\n"), /sudoers\.d/);
});

test("review: without root the rule's text is unknown: a note, never a rewrite", () => {
  const plan = planBundleWrappers(config, { ...installed(), sudoers: { ...installed().sudoers, text: undefined } });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /cannot be checked without root/);
});
