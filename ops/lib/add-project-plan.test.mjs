import { test } from "node:test";
import assert from "node:assert/strict";
import { hookFileContent } from "../hooks/hook-file.mjs";
import { desiredGitConfig, findProject, hasMainRef, obsoleteGitKeys, planAddProject, workspaceFolders } from "./add-project-plan.mjs";
import { describeAction } from "./plan.mjs";
import { checkoutPath } from "./layout.mjs";

const shop = { name: "shop", owner: "someone", repo: "shop-app" };
const config = { hostName: "box", root: "/srv/nbs", node: {}, projects: [shop] };
const hookSource = "#!/usr/bin/env node\nconsole.log('hook');\n";
const installedHook = hookFileContent(hookSource, "/opt/nbs/node/bin/node");
const repo = "/srv/nbs/shop.git";
const dir = (owner, group, mode) => ({ exists: true, kind: "dir", owner, group, mode });
// PRM-S6: what ADR-0003's add-project wrote in every mailbox (the keys that used the tokens).
const legacyKeys = [
  ["remote.origin.url", "https://project@github.com/someone/shop-app.git"],
  ["remote.origin.pushurl", "nbs-push-disabled://origin-is-fetch-only"],
  ["remote.origin.fetch", "refs/heads/main:refs/heads/main"],
  ["remote.backup.url", "https://backup@github.com/someone/shop-nbs-backup.git"],
  ["credential.https://github.com.helper", "!f() { :; }; f"],
];

/** A host where add-project shop already ran (PRM-S6: no token, no remote) and main came in. */
const added = () => ({
  passwd: [{ name: "factory", uid: 998, gid: 998, home: "/var/lib/factory", shell: "/usr/bin/git-shell" }],
  hookSource,
  hookContent: installedHook,
  gitConfig: new Map(desiredGitConfig(shop).map(([key, value]) => [key, [value]])),
  mainFetched: true,
  paths: {
    "/srv/nbs": dir("factory", "factory", 0o750),
    [repo]: dir("factory", "factory", 0o2750),
    [`${repo}/config`]: { exists: true, kind: "file" },
    [`${repo}/hooks`]: dir("root", "root", 0o755),
    [`${repo}/hooks/pre-receive`]: { exists: true, kind: "file", owner: "root", group: "root", mode: 0o755 },
    "/srv/nbs/archive/shop": dir("factory", "factory", 0o750),
    "/srv/nbs/archive/shop/state": dir("factory", "factory", 0o750),
  },
});

/** A host with install-host done and nothing of the project. */
const fresh = () => {
  const facts = added();
  const keep = ["/srv/nbs"];
  return { ...facts, hookContent: null, gitConfig: null, mainFetched: false, paths: Object.fromEntries(keep.map((path) => [path, facts.paths[path]])) };
};

const types = (plan) => plan.actions.map((action) => action.type);

test("HOST-R6: a second run plans no action", () => {
  const plan = planAddProject(config, shop, added());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
});

test("HOST-R7: an undeclared project stops the script and lists the declared ones", () => {
  const { ok, plan } = findProject(config, "blog");
  assert.equal(ok, false);
  assert.match(plan.stops[0], /"blog" is not declared in config\/hosts\/box.json \(declared: shop\)/);
  assert.deepEqual(plan.actions, []);
});

test("HOST-R7: without install-host, the script stops", () => {
  const plan = planAddProject(config, shop, { ...added(), passwd: [] });
  assert.match(plan.stops[0], /install-host/);
});

test("HOST-R8, R11: a new project gets its bare repo, settings, hook and archive, in order", () => {
  const plan = planAddProject(config, shop, fresh());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), [
    "initBareRepo",
    ...desiredGitConfig(shop).map(() => "setGitConfig"),
    "fixOwnerMode",
    "createFile",
    "createDir",
    "createDir",
  ]);
  assert.equal(plan.actions[0].path, repo);
  assert.deepEqual(plan.actions.at(-3), { type: "createFile", path: `${repo}/hooks/pre-receive`, kind: "file", owner: "root", group: "root", mode: 0o755, content: installedHook });
});

test("HOST-R8: the repo refuses deletions and non-fast-forwards on its own", () => {
  const settings = Object.fromEntries(desiredGitConfig(shop));
  assert.equal(settings["receive.denydeletes"], "true");
  assert.equal(settings["receive.denynonfastforwards"], "true");
});

test("ADR-0015, PRM-S6: the mailbox has no remote and no credential helper: only its own settings", () => {
  assert.deepEqual(desiredGitConfig(shop).map(([key]) => key), ["core.sharedrepository", "receive.denydeletes", "receive.denynonfastforwards"]);
});

test("HOST-R6: a changed setting is set back, the others are left alone", () => {
  const facts = added();
  const gitConfig = new Map(facts.gitConfig).set("receive.denydeletes", ["false"]);
  assert.deepEqual(planAddProject(config, shop, { ...facts, gitConfig }).actions, [
    { type: "setGitConfig", repo, key: "receive.denydeletes", value: "true" },
  ]);
});

test("HOST-R6: a multi-valued setting is replaced by the single desired value", () => {
  const facts = added();
  const gitConfig = new Map(facts.gitConfig).set("receive.denydeletes", ["true", "false"]);
  assert.deepEqual(types(planAddProject(config, shop, { ...facts, gitConfig })), ["setGitConfig"]);
});

test("HOST-R6, R9: an outdated hook is replaced (the only file the scripts overwrite)", () => {
  const plan = planAddProject(config, shop, { ...added(), hookContent: "#!/old\n" });
  assert.deepEqual(types(plan), ["replaceFile"]);
  assert.equal(plan.actions[0].content, installedHook);
});

test("HOST-R9: the installed hook runs on the factory's Node (ADR-0004)", () => {
  assert.equal(installedHook.split("\n")[0], "#!/opt/nbs/node/bin/node");
});

test("HOST-R9: a hooks folder writable by factory is given back to root", () => {
  const facts = added();
  const paths = { ...facts.paths, [`${repo}/hooks`]: dir("factory", "factory", 0o2750) };
  assert.deepEqual(types(planAddProject(config, shop, { ...facts, paths })), ["fixOwnerMode"]);
});

test("HOST-R8: a folder that is not a Git repo stops the script", () => {
  const facts = added();
  const { [`${repo}/config`]: _removed, ...paths } = facts.paths;
  assert.match(planAddProject(config, shop, { ...facts, paths }).stops[0], /not a bare Git repo/);
});

test("HOST-R1: without root, unreadable parts become notes", () => {
  const plan = planAddProject(config, shop, { ...added(), gitConfig: null, hookContent: undefined });
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.notes.filter((note) => /without root/.test(note)).length, 2);
});

test("PRM-S6: an existing mailbox loses every remote and credential key (ADR-0003's tokens); nothing else is unset", () => {
  const facts = added();
  const gitConfig = new Map([...facts.gitConfig, ...legacyKeys.map(([key, value]) => [key, [value]])]);
  const plan = planAddProject(config, shop, { ...facts, gitConfig });
  assert.deepEqual(plan.actions, legacyKeys.map(([key]) => ({ type: "unsetGitConfig", repo, key })));
  assert.deepEqual(obsoleteGitKeys(gitConfig), legacyKeys.map(([key]) => key));
  assert.deepEqual(obsoleteGitKeys(facts.gitConfig), []);
  // Any other remote or credential key goes too: the mailbox has no remote (ADR-0015).
  assert.deepEqual(obsoleteGitKeys(new Map([["remote.factory.url", ["x"]], ["credential.helper", ["store"]], ["core.bare", ["true"]]])), ["remote.factory.url", "credential.helper"]);
});

test("PRM-S6: no action ever fetches from GitHub, and no token step is printed", () => {
  for (const facts of [fresh(), { ...added(), mainFetched: false }]) {
    const plan = planAddProject(config, shop, facts);
    assert.equal(plan.actions.some((action) => action.type === "fetchMain"), false);
    assert.doesNotMatch(plan.notes.join("\n"), /Fine-grained|install -o factory|\/etc\/nbs\/tokens/);
  }
});

test("PRM-S6: while /etc/nbs/tokens remains, a note says to revoke the tokens on GitHub first, then remove it; no action touches it", () => {
  const facts = added();
  const plan = planAddProject(config, shop, { ...facts, paths: { ...facts.paths, "/etc/nbs/tokens": dir("root", "factory", 0o750) } });
  const notes = plan.notes.join("\n");
  assert.match(notes, /revoke .*on GitHub first/);
  assert.match(notes, /sudo rm -r \/etc\/nbs\/tokens/);
  assert.equal(plan.actions.some((action) => (action.path ?? "").startsWith("/etc/nbs")), false);
});

test("PRM-S6: a mailbox without main says main comes in through nbs pr <project> --sync (the old layout: move to the workspaces first)", () => {
  assert.match(planAddProject(moved, shop, freshMoved()).notes.join("\n"), /nbs pr shop --sync/);
  assert.match(planAddProject(config, shop, fresh()).notes.join("\n"), /needs the split layout: move this host to the split layout first/);
  assert.doesNotMatch(planAddProject(config, shop, added()).notes.join("\n"), /--sync/);
});

test("PRM-S6, ADR-0015: no note asks the user's git to read the mailbox; one says to remove such a remote from an earlier add-project", () => {
  const notes = planAddProject(config, shop, added()).notes.join("\n");
  assert.doesNotMatch(notes, /git remote add factory|--add safe\.directory/);
  assert.match(notes, /git remote remove factory/);
  // The old note also had the user trust the mailbox in their global config: that entry goes too (--fixed-value: the path has dots).
  assert.match(notes, /git config --global --fixed-value --unset-all safe\.directory \/srv\/nbs\/shop\.git/);
});

test("PRM-S6: removing a key is a plan action that says what it removes and from where (a dry run shows it)", () => {
  const text = describeAction({ type: "unsetGitConfig", repo, key: "remote.origin.url" });
  assert.match(text, /remote\.origin\.url/);
  assert.match(text, /\/srv\/nbs\/shop\.git/);
});

test("PRM-S6: an /etc/nbs/tokens that can't be read without root still gets the note", () => {
  const facts = added();
  const notes = planAddProject(config, shop, { ...facts, paths: { ...facts.paths, "/etc/nbs/tokens": { unreadable: true } } }).notes.join("\n");
  assert.match(notes, /sudo rm -r \/etc\/nbs\/tokens/);
});

test("HOST-R12: main is found loose or packed", () => {
  assert.equal(hasMainRef(true, null), true);
  assert.equal(hasMainRef(false, `# pack-refs with: peeled\n${"a".repeat(40)} refs/heads/main\n`), true);
  assert.equal(hasMainRef(false, `${"a".repeat(40)} refs/heads/main-old\n`), false);
  assert.equal(hasMainRef(false, null), false);
});

test("HOST-R7: a declared project is found", () => {
  assert.deepEqual(findProject(config, "shop"), { ok: true, project: shop });
});

test("HOST-R8: an existing bare repo with the wrong owner is reported and fixed", () => {
  const facts = added();
  const paths = { ...facts.paths, [repo]: dir("root", "root", 0o755) };
  const plan = planAddProject(config, shop, { ...facts, paths });
  assert.deepEqual(plan.actions.map((action) => [action.type, action.path, action.mode]), [["fixOwnerMode", repo, 0o2750]]);
});

test("HOST-R1: an existing bare repo unreadable without root becomes a note", () => {
  const facts = added();
  const plan = planAddProject(config, shop, { ...facts, paths: { ...facts.paths, [repo]: { unreadable: true } } });
  assert.deepEqual(plan.stops, []);
  assert.match(plan.notes[0], /shop.git: cannot be checked without root/);
});


// ---- WS-S2b: with layout split (WS-R3, R6; LAY-R2) ----
const moved = { ...config, root: "/home/me/work", layout: "split" };
const ws = "/home/me/work/projects/shop-ws";
// LAY-R2: what passes between the VM and the user, in exchange/<project>/.
const ex = "/home/me/work/exchange/shop";
const mailbox = `${ex}/mailbox.git`;

/** A host with install-host done, the user's workspaces root ready, nothing of the project. */
const freshMoved = () => {
  const facts = fresh();
  return {
    ...facts,
    passwd: [...facts.passwd, { name: "me", uid: 1000, gid: 1000, home: "/home/me", shell: "/bin/bash" }],
    instanceRecord: null,
    paths: {
      ...facts.paths,
      "/": dir("root", "root", 0o755),
      "/home": dir("root", "root", 0o755),
      "/home/me": dir("me", "me", 0o751),
      "/home/me/work": dir("me", "me", 0o755),
      // LAY-R4: made by install-host (LAY-S2).
      "/home/me/work/projects": dir("me", "me", 0o755),
      "/home/me/work/exchange": dir("factory", "factory", 0o2750),
      "/home/me/work/nbs-instance": dir("me", "me", 0o755),
      // WS-S3b: with the setting, install-host's mark is the factory's state folder.
      "/home/me/work/exchange/state": dir("factory", "factory", 0o750),
    },
  };
};

test("WS-R3, WS-S2b: with the setting, a new project gets its workspace and worktrees (the user's, 755), then its mailbox and logs in it", () => {
  const plan = planAddProject(moved, shop, freshMoved());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.slice(0, 2), [
    { type: "createDir", path: ws, kind: "dir", owner: "me", group: "me", mode: 0o755 },
    { type: "createDir", path: `${ws}/worktrees`, kind: "dir", owner: "me", group: "me", mode: 0o755 },
  ]);
  // LAY-R2, R4 (LAY-S2): exchange/<project>/ (factory, 2750), then the two drops in it, one writer each (ADR-0015).
  // Review of LAY-S2: factory's folders made by factory; root makes only the user's to-vm/ there.
  assert.deepEqual(plan.actions.slice(2, 5).map((action) => [action.type, action.path, action.owner, action.group, action.mode]), [
    ["makeDirAsFactory", ex, undefined, undefined, 0o2750],
    ["makeDirAsFactory", `${ex}/from-vm`, undefined, undefined, 0o2750],
    ["createDir", `${ex}/to-vm`, "me", "factory", 0o2750],
  ]);
  // LAY-S2: exchange/<project>/ is factory's: factory initialises the mailbox there itself; root makes no folder in it.
  assert.deepEqual(plan.actions[5], { type: "initBareRepo", path: mailbox, owner: "factory" });
  assert.equal(plan.actions.some((action) => action.type === "createDir" && action.path === mailbox), false);
  assert.deepEqual(plan.actions.at(-3).path, `${mailbox}/hooks/pre-receive`);
  assert.deepEqual(plan.actions.slice(-2).map((action) => [action.type, action.path, action.owner, action.mode]), [
    ["makeDirAsFactory", `${ex}/logs`, undefined, 0o2750],
    ["makeDirAsFactory", `${ex}/logs/state`, undefined, 0o2750],
  ]);
  // Arbiter 3: never the user's checkout.
  const checkout = checkoutPath(moved, "shop");
  assert.equal(plan.actions.some((action) => action.path === checkout || action.path?.startsWith?.(`${checkout}/`)), false);
  assert.equal(plan.actions.some((action) => /^\/srv\/nbs\/(shop|archive)/.test(action.path ?? action.repo)), false);
  assert.equal(plan.notes.some((note) => note.includes("git remote add factory")), false);
});

const ROOT_ACTIONS = ["createDir", "createFile", "replaceFile", "fixOwnerMode"];
const rootBelow = (plan) => plan.actions.filter((action) => ROOT_ACTIONS.includes(action.type) && action.path.startsWith(`${ex}/`));

test("LAY-R3 (review of LAY-S2): every root action below factory's exchange/<project>/ walks from the factory root, never following a link on the way (a new project)", () => {
  const plan = planAddProject(moved, shop, freshMoved());
  const below = rootBelow(plan);
  assert.deepEqual(below.map((action) => action.path).sort(), [`${ex}/to-vm`, `${mailbox}/hooks`, `${mailbox}/hooks/pre-receive`].sort());
  for (const action of below) assert.equal(action.walkFrom, "/home/me/work", action.path);
  // Its own folders, the user's (projects/…), need no walk: their parents are the user's, checked (WS-R6).
  assert.equal(plan.actions.find((action) => action.path === ws).walkFrom, undefined);
  // The old layout: as before.
  assert.equal(planAddProject(config, shop, fresh()).actions.some((action) => action.walkFrom !== undefined), false);
});

test("LAY-R3 (review of LAY-S2): an existing project whose hook, hooks folder, to-vm/ and mailbox need fixing: every root action below exchange/<project>/ walks from the factory root", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, {
    ...facts,
    hookContent: "#!/old\n",
    gitConfig: new Map(desiredGitConfig(shop).map(([key, value]) => [key, [value]])),
    mainFetched: true,
    paths: {
      ...facts.paths,
      [ws]: dir("me", "me", 0o755),
      [`${ws}/worktrees`]: dir("me", "me", 0o755),
      [ex]: dir("factory", "factory", 0o2750),
      [`${ex}/from-vm`]: dir("factory", "factory", 0o2750),
      [`${ex}/to-vm`]: dir("me", "factory", 0o750),
      [mailbox]: dir("factory", "factory", 0o700),
      [`${mailbox}/config`]: { exists: true, kind: "file" },
      [`${mailbox}/hooks`]: dir("factory", "factory", 0o775),
      [`${mailbox}/hooks/pre-receive`]: { exists: true, kind: "file", owner: "root", group: "root", mode: 0o755 },
      [`${ex}/logs`]: dir("factory", "factory", 0o2750),
      [`${ex}/logs/state`]: dir("factory", "factory", 0o2750),
    },
  });
  const below = rootBelow(plan);
  for (const path of [`${ex}/to-vm`, `${mailbox}/hooks`, `${mailbox}/hooks/pre-receive`]) assert.ok(below.some((action) => action.path === path), `${path} fixed by root`);
  assert.ok(below.some((action) => action.type === "replaceFile"), "the hook replaced");
  for (const action of below) assert.equal(action.walkFrom, "/home/me/work", `${action.type} ${action.path}`);
});

test("WS-R6, WS-S2b: an unsafe workspaces root, workspace or instance folder stops the script before any change, naming the folder", () => {
  const cases = [
    ["/home/me/work", dir("factory", "factory", 0o755), "/home/me/work"],
    ["/home/me", dir("me", "factory", 0o770), "/home/me"],
    [ws, dir("me", "me", 0o757), ws],
    ["/home/me/work/nbs-instance", { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 }, "nbs-instance"],
  ];
  for (const [path, observed, named] of cases) {
    const facts = freshMoved();
    const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [path]: observed } });
    assert.deepEqual(plan.actions, [], path);
    assert.ok(plan.stops.some((stop) => stop.includes(named)), path);
  }
});

test("WS-R6, WS-S2b: a missing workspaces root stops (the user creates it); a missing instance folder does not", () => {
  const facts = freshMoved();
  const { "/home/me/work": _, ...noRoot } = facts.paths;
  assert.ok(planAddProject(moved, shop, { ...facts, paths: noRoot }).stops.some((stop) => stop.includes("/home/me/work")));
  const { "/home/me/work/nbs-instance": __, ...noInstance } = facts.paths;
  assert.deepEqual(planAddProject(moved, shop, { ...facts, paths: noInstance }).stops, []);
});

test("WS-R3, WS-S2b: a workspace already there and owned by someone else than the workspaces root's owner stops", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [ws]: dir("other", "other", 0o755) } });
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes(ws) && stop.includes("other")));
});

test("WS-R6, WS-S2b: /etc/nbs/instance.json naming another instance checkout stops, naming both", () => {
  const plan = planAddProject(moved, shop, { ...freshMoved(), instanceRecord: JSON.stringify({ path: "/srv/elsewhere" }) });
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes("/srv/elsewhere") && stop.includes("/home/me/work/nbs-instance/data")));
});

test("WS-R6, WS-S2b: a second run with the setting plans no action", () => {
  const facts = freshMoved();
  const done = {
    ...added(),
    passwd: facts.passwd,
    instanceRecord: null,
    paths: {
      ...facts.paths,
      [ws]: dir("me", "me", 0o755),
      [`${ws}/worktrees`]: dir("me", "me", 0o755),
      [ex]: dir("factory", "factory", 0o2750),
      [`${ex}/from-vm`]: dir("factory", "factory", 0o2750),
      [`${ex}/to-vm`]: dir("me", "factory", 0o2750),
      [mailbox]: dir("factory", "factory", 0o2750),
      [`${mailbox}/config`]: { exists: true, kind: "file" },
      [`${mailbox}/hooks`]: dir("root", "root", 0o755),
      [`${mailbox}/hooks/pre-receive`]: { exists: true, kind: "file", owner: "root", group: "root", mode: 0o755 },
      [`${ex}/logs`]: dir("factory", "factory", 0o2750),
      [`${ex}/logs/state`]: dir("factory", "factory", 0o2750),
    },
  };
  const plan = planAddProject(moved, shop, done);
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
});

test("WS-R3, WS-R6, WS-S2b: a folder of the workspace's chain that others can't pass through stops (Ubuntu's 750 home)", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, "/home/me": dir("me", "me", 0o750) } });
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes("/home/me") && stop.includes("o+x")));
});

test("WS-R3, WS-S2b: the user's workspace at another mode is set back to 755; a worktrees that is not a folder stops", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [ws]: dir("me", "me", 0o700) } });
  assert.deepEqual(plan.actions[0], { type: "fixOwnerMode", path: ws, kind: "dir", owner: "me", group: "me", mode: 0o755, from: "me:me 700" });
  const file = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [`${ws}/worktrees`]: { exists: true, kind: "file", owner: "me", group: "me", mode: 0o644 } } });
  assert.ok(file.stops.some((stop) => stop.includes(`${ws}/worktrees`)));
});

test("WS-D10, WS-S2b: a workspaces root owned by root stops (the workspace would be root's, not the user's)", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, "/home/me/work": dir("root", "root", 0o755) } });
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes("/home/me/work") && stop.includes("root")));
});

test("WS-D10, WS-S2b: worktrees/ of another user stops like the workspace; an owner with no account name stops", () => {
  const facts = freshMoved();
  const other = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [ws]: dir("me", "me", 0o755), [`${ws}/worktrees`]: dir("other", "other", 0o755) } });
  assert.deepEqual(other.actions, []);
  assert.ok(other.stops.some((stop) => stop.includes(`${ws}/worktrees`) && stop.includes("other")));
  const numeric = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, "/home/me/work": dir("1001", "1001", 0o755) } });
  assert.deepEqual(numeric.actions, []);
  assert.ok(numeric.stops.some((stop) => stop.includes("/home/me/work") && stop.includes("1001")));
});

test("WS-S2b, PRM-S6: with the setting, the mailbox gets no remote and nothing is fetched", () => {
  const plan = planAddProject(moved, shop, freshMoved());
  assert.equal(plan.actions.some((action) => action.type === "fetchMain" || /^(remote|credential)\./.test(action.key ?? "")), false);
});

test("WS-D10, WS-S3b: with the setting, the factory counts as installed by its account and its state folder, not paths.root", () => {
  const facts = freshMoved();
  const withoutRoot = Object.fromEntries(Object.entries(facts.paths).filter(([path]) => !path.startsWith(config.root)));
  const state = { exists: true, kind: "dir", owner: "factory", group: "factory", mode: 0o750 };
  const installedHere = planAddProject(moved, shop, { ...facts, paths: { ...withoutRoot, "/home/me/work/exchange/state": state } });
  assert.equal(installedHere.stops.some((stop) => stop.includes("not installed")), false);
  const noState = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, "/home/me/work/exchange/state": { exists: false } } });
  assert.ok(noState.stops.some((stop) => stop.includes("not installed")));
});

test("WS-D10, WS-S3b review: a state folder that can't be read without root is not 'not installed': the plan says to use sudo or log in again", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, "/home/me/work/exchange/state": { unreadable: true } } });
  assert.equal(plan.stops.some((stop) => stop.includes("not installed")), false);
  assert.ok(plan.stops.some((stop) => stop.includes("/home/me/work/exchange/state") && /sudo/.test(stop) && /log in again/.test(stop)), plan.stops.join("\n"));
});

test("LAY-R3, R4 (LAY-S2): exchange/ missing (install-host not run for the split layout), a link, or not factory's stops before any change, naming it", () => {
  const exchange = "/home/me/work/exchange";
  const cases = [
    [exchange, undefined, /install-host/],
    [exchange, { exists: true, kind: "symlink", owner: "factory", group: "factory", mode: 0o777 }, /link/],
    [exchange, dir("me", "me", 0o755), /factory/],
    [ex, { exists: true, kind: "symlink", owner: "factory", group: "factory", mode: 0o777 }, /link/],
    [ex, dir("me", "me", 0o2750), /factory/],
    [ex, { exists: true, kind: "file", owner: "factory", group: "factory", mode: 0o640 }, /not a folder|not a directory/],
    // Arbiter 4, review R3: factory's but another group, or writable by others.
    [exchange, dir("factory", "me", 0o2750), /group/],
    [exchange, dir("factory", "factory", 0o777), /writable/],
    [ex, dir("factory", "me", 0o2750), /group/],
    [ex, dir("factory", "factory", 0o777), /writable/],
  ];
  for (const [path, observed, why] of cases) {
    const facts = freshMoved();
    const paths = { ...facts.paths };
    if (observed === undefined) delete paths[path];
    else paths[path] = observed;
    const plan = planAddProject(moved, shop, { ...facts, paths });
    assert.deepEqual(plan.actions, [], path);
    const stop = plan.stops.find((line) => line.includes(path)) ?? "";
    assert.match(stop, why, path);
  }
});

test("LAY-R3 (LAY-S2): add-project observes exchange/ and exchange/<project>/ (so their checks see them)", () => {
  const folders = workspaceFolders(moved, "shop");
  assert.ok(folders.includes("/home/me/work/exchange"));
  assert.ok(folders.includes(ex));
});

test("HOST-R8 (review of LAY-S2): a mailbox folder without a config says it may be an interrupted git init, to remove", () => {
  const facts = freshMoved();
  const plan = planAddProject(moved, shop, { ...facts, paths: { ...facts.paths, [mailbox]: dir("factory", "factory", 0o2750) } });
  assert.match(plan.stops.join("\n"), /not a bare Git repo.*interrupted/);
});
