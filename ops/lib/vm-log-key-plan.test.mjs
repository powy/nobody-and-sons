import { test } from "node:test";
import assert from "node:assert/strict";
import { PUBLISHED_KEYS_DIR, VM_KEYS_DIR } from "./layout.mjs";
import { describeAction, formatPlan } from "./plan.mjs";
import { keyComment, logKeyPaths, managedPaths, parsePin, planVmLogKey, planVmLogKeyFolders, publicKeyLine } from "./vm-log-key-plan.mjs";

const config = { root: "/srv/nbs", projects: [{ name: "shop", github: "someone/shop" }] };
const paths = logKeyPaths("shop");
const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOcurrentcurrentcurrentcurrentcurrentcurr";
const NEXT = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOnextnextnextnextnextnextnextnextnextnext";
const PIN = "192.168.122.50 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPinPinPinPinPinPinPinPinPinPinPinPinPin\n";
const PIN_PATH = "/var/lib/libvirt/images/nbs-shop.known_hosts";

const dir = (owner, mode) => ({ exists: true, kind: "dir", owner, group: owner, mode });
const file = (owner, mode) => ({ exists: true, kind: "file", owner, group: owner, mode });
const missing = { exists: false };

/** A host where the tool already ran for shop, the VM running. */
const done = () => ({
  projectName: "shop",
  paths: {
    [VM_KEYS_DIR]: dir("factory", 0o700),
    [paths.dir]: dir("factory", 0o700),
    [paths.key]: file("factory", 0o600),
    [paths.pub]: file("factory", 0o644),
    [paths.nextKey]: missing,
    [paths.nextPub]: missing,
    [paths.knownHosts]: file("factory", 0o644),
    [PUBLISHED_KEYS_DIR]: dir("root", 0o755),
    [paths.published]: file("root", 0o644),
    [paths.publishedNext]: missing,
  },
  texts: {
    pub: `${KEY} factory@host\n`,
    nextPub: null,
    knownHosts: PIN,
    published: publicKeyLine(`${KEY} x`, "shop"),
    publishedNext: null,
  },
  keyMatches: true,
  nextMatches: null,
  fingerprint: "256 SHA256:abc nbs-log-copy:shop (ED25519)",
  pin: { path: PIN_PATH, text: PIN },
  vm: { running: true, address: "192.168.122.50" },
});

/** A host where the tool never ran (install-host made /etc/nbs and factory's home). */
const fresh = () => ({
  ...done(),
  paths: Object.fromEntries(Object.keys(done().paths).map((path) => [path, missing])),
  texts: { pub: null, nextPub: null, knownHosts: null, published: null, publishedNext: null },
  keyMatches: null,
  fingerprint: null,
});

const types = (plan) => plan.actions.map((action) => action.type);
const withPaths = (facts, changes) => ({ ...facts, paths: { ...facts.paths, ...changes } });
const withTexts = (facts, changes) => ({ ...facts, texts: { ...facts.texts, ...changes } });

test("HRLY-R8: the key's files live in factory's home, one folder per project; the public half is published under /etc/nbs", () => {
  assert.equal(VM_KEYS_DIR, "/var/lib/factory/vm-keys");
  assert.equal(PUBLISHED_KEYS_DIR, "/etc/nbs/vm-keys");
  assert.deepEqual(paths, {
    dir: "/var/lib/factory/vm-keys/shop",
    key: "/var/lib/factory/vm-keys/shop/id_ed25519",
    pub: "/var/lib/factory/vm-keys/shop/id_ed25519.pub",
    nextKey: "/var/lib/factory/vm-keys/shop/id_ed25519.next",
    nextPub: "/var/lib/factory/vm-keys/shop/id_ed25519.next.pub",
    knownHosts: "/var/lib/factory/vm-keys/shop/known_hosts",
    published: "/etc/nbs/vm-keys/shop.pub",
    publishedNext: "/etc/nbs/vm-keys/shop.next.pub",
  });
  assert.equal(keyComment("shop"), "nbs-log-copy:shop");
});

test("HRLY-R8: publicKeyLine keeps only an ed25519 key and puts the project's comment on it", () => {
  assert.equal(publicKeyLine(`${KEY} factory@host\n`, "shop"), `${KEY} nbs-log-copy:shop\n`);
  assert.equal(publicKeyLine(KEY, "shop"), `${KEY} nbs-log-copy:shop\n`);
  assert.equal(publicKeyLine("ssh-rsa AAAAB3NzaC1yc2E x\n", "shop"), null);
  assert.equal(publicKeyLine(`${KEY} a\n${NEXT} b\n`, "shop"), null, "one key only");
  assert.equal(publicKeyLine(`command="x" ${KEY}`, "shop"), null, "no options");
  assert.equal(publicKeyLine("", "shop"), null);
});

test("HRLY-R8: parsePin accepts only address + ed25519 lines (the pin comes from ssh-keyscan of a VM)", () => {
  assert.deepEqual(parsePin(PIN), { ok: true });
  assert.deepEqual(parsePin(`# comment\n${PIN}`), { ok: true });
  assert.equal(parsePin("").ok, false);
  assert.equal(parsePin("192.168.122.50 ssh-rsa AAAAB3 x\n").ok, false);
  assert.equal(parsePin("@cert-authority * ssh-ed25519 AAAA\n").ok, false);
  assert.equal(parsePin("* ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP\n").ok, false, "no wildcard host");
  assert.equal(parsePin(`${PIN}\x1b[2J\n`).ok, false);
});

test("HRLY-R8, HRLY-F1: a fresh host gets the folders made as factory, a key made as factory, the known_hosts copy of the pin and the published half", () => {
  const plan = planVmLogKey(config, fresh(), "ensure");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["makeDirAsFactory", "createDir", "makeDirAsFactory", "generateKey", "writeAsFactory", "publishKey"]);
  const [keysDir, publishedDir, projectDir, generate, knownHosts, publish] = plan.actions;
  assert.deepEqual(keysDir, { type: "makeDirAsFactory", path: VM_KEYS_DIR, mode: 0o700 });
  assert.deepEqual(projectDir, { type: "makeDirAsFactory", path: paths.dir, mode: 0o700 });
  assert.deepEqual(generate, { type: "generateKey", path: paths.key, comment: "nbs-log-copy:shop" });
  assert.deepEqual(knownHosts, { type: "writeAsFactory", path: paths.knownHosts, content: PIN, mode: 0o644, from: PIN_PATH });
  assert.deepEqual([publishedDir.path, publishedDir.owner, publishedDir.mode], [PUBLISHED_KEYS_DIR, "root", 0o755]);
  assert.deepEqual(publish, { type: "publishKey", source: paths.pub, target: paths.published, project: "shop" });
});

test("HRLY-R8: run again, nothing to do (idempotent)", () => {
  const plan = planVmLogKey(config, done(), "ensure");
  assert.deepEqual(plan, { stops: [], actions: [], notes: [] });
  assert.match(formatPlan("vm-log-key shop", plan), /Nothing to do\./);
});

test("HRLY-R8, HRLY-F1: wrong modes are fixed as factory, never by recreating the key", () => {
  const facts = withPaths(done(), { [paths.dir]: dir("factory", 0o755), [paths.key]: file("factory", 0o644), [paths.knownHosts]: file("factory", 0o600) });
  const plan = planVmLogKey(config, facts, "ensure");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["chmodAsFactory", "chmodAsFactory", "chmodAsFactory"]);
  assert.deepEqual(plan.actions.map((action) => [action.path, action.mode]), [
    [paths.dir, 0o700],
    [paths.key, 0o600],
    [paths.knownHosts, 0o644],
  ]);
});

test("HRLY-R8, HRLY-F1: a path of factory's folder owned by another account stops: root never takes it over", () => {
  for (const path of [VM_KEYS_DIR, paths.dir, paths.key, paths.knownHosts]) {
    const seen = done().paths[path];
    const plan = planVmLogKey(config, withPaths(done(), { [path]: { ...seen, owner: "root", group: "root" } }), "ensure");
    assert.match(plan.stops.join("\n"), /by hand/, path);
    assert.deepEqual(plan.actions, []);
  }
});

test("HRLY-F3: with several projects, the shared folders are planned once, by planVmLogKeyFolders", () => {
  const two = { ...config, projects: [...config.projects, { name: "blog", github: "someone/blog" }] };
  const blog = logKeyPaths("blog");
  const blogFresh = { ...fresh(), projectName: "blog", paths: Object.fromEntries(managedPaths("blog").map((path) => [path, missing])) };
  const plans = [planVmLogKeyFolders(fresh()), planVmLogKey(two, fresh(), "ensure", { withFolders: false }), planVmLogKey(two, blogFresh, "ensure", { withFolders: false })];
  const created = plans.flatMap((plan) => plan.actions).filter((action) => ["makeDirAsFactory", "createDir"].includes(action.type)).map((action) => action.path);
  assert.deepEqual(created, [VM_KEYS_DIR, PUBLISHED_KEYS_DIR, paths.dir, blog.dir]);
  assert.deepEqual(managedPaths("shop").length, 10);
});

test("HRLY-R8: a recreated VM's new pin replaces the known_hosts copy", () => {
  const newPin = PIN.replace("PinPin", "NewNew");
  const plan = planVmLogKey(config, { ...done(), pin: { path: PIN_PATH, text: newPin } }, "ensure");
  assert.deepEqual(types(plan), ["writeAsFactory"]);
  assert.equal(plan.actions[0].content, newPin);
});

test("HRLY-R8: no pin yet (no VM created) is a note, not a stop; a pin that isn't one stops", () => {
  const none = planVmLogKey(config, { ...fresh(), pin: { path: PIN_PATH, text: null } }, "ensure");
  assert.deepEqual(none.stops, []);
  assert.ok(!types(none).includes("writeAsFactory"));
  assert.match(none.notes.join("\n"), /no host key pinned.*create-vm/);
  const noPool = planVmLogKey(config, { ...fresh(), pin: { error: "pool default not found" } }, "ensure");
  assert.deepEqual(noPool.stops, []);
  assert.match(noPool.notes.join("\n"), /pool default not found/);
  const bad = planVmLogKey(config, { ...done(), pin: { path: PIN_PATH, text: "* ssh-rsa AAAA\n" } }, "ensure");
  assert.match(bad.stops.join("\n"), /nbs-shop\.known_hosts/);
  assert.deepEqual(bad.actions, []);
});

test("HRLY-R8: half a key, or a private key that doesn't match its public half, stops: nothing is overwritten", () => {
  const half = planVmLogKey(config, withPaths(done(), { [paths.pub]: missing }), "ensure");
  assert.match(half.stops.join("\n"), /id_ed25519/);
  assert.deepEqual(half.actions, []);
  const mismatch = planVmLogKey(config, { ...done(), keyMatches: false }, "ensure");
  assert.match(mismatch.stops.join("\n"), /do not match/);
  const linked = planVmLogKey(config, withPaths(done(), { [paths.key]: { exists: true, kind: "symlink", owner: "factory", group: "factory", mode: 0o777 } }), "ensure");
  assert.ok(linked.stops.length, "a link in place of the key stops");
});

test("HRLY-R8: a link (or anything but a folder or file) anywhere in factory's tree stops the plan, in every mode", () => {
  const link = { exists: true, kind: "symlink", owner: "factory", group: "factory", mode: 0o777 };
  for (const path of [VM_KEYS_DIR, paths.dir, paths.knownHosts, paths.nextKey, paths.pub]) {
    for (const mode of ["ensure", "rotate", "check"]) {
      const plan = planVmLogKey(config, withPaths(done(), { [path]: link }), mode);
      assert.ok(plan.stops.length, `${mode}: a link at ${path} stops`);
      assert.deepEqual(plan.actions, [], `${mode}: nothing planned with a link at ${path}`);
    }
  }
  const gone = logKeyPaths("gone");
  for (const path of [VM_KEYS_DIR, gone.dir]) {
    const plan = planVmLogKey(config, { ...fresh(), projectName: "gone", paths: { [path]: link, [gone.dir]: path === gone.dir ? link : dir("factory", 0o700) } }, "remove");
    assert.ok(plan.stops.length, `remove: a link at ${path} stops`);
    assert.deepEqual(plan.actions, []);
  }
});

test("HRLY-R8: a project name that isn't one (a path, empty) stops every mode, --remove included", () => {
  for (const name of ["..", "../x", "", "a/b", "Shop", "-x"]) {
    for (const mode of ["ensure", "rotate", "remove", "check"]) {
      const plan = planVmLogKey(config, { ...fresh(), projectName: name }, mode);
      assert.ok(plan.stops.length, `${mode} ${JSON.stringify(name)} stops`);
      assert.deepEqual(plan.actions, []);
    }
  }
});

test("HRLY-R8: a published half that differs from the key is published again", () => {
  const plan = planVmLogKey(config, withTexts(done(), { published: `${NEXT} nbs-log-copy:shop\n` }), "ensure");
  assert.deepEqual(types(plan), ["publishKey"]);
});

test("HRLY-R8: an unknown project stops (its folder is removed only with --remove)", () => {
  const plan = planVmLogKey(config, { ...done(), projectName: "gone" }, "ensure");
  assert.match(plan.stops.join("\n"), /unknown project gone.*--remove/);
});

test("HRLY-R8: without root (a dry run), factory's folder can't be read: notes only, nothing planned inside it", () => {
  const facts = withPaths(withTexts(done(), { pub: undefined, knownHosts: undefined }), { [VM_KEYS_DIR]: { unreadable: true }, [paths.dir]: { unreadable: true }, [paths.key]: { unreadable: true }, [paths.pub]: { unreadable: true }, [paths.knownHosts]: { unreadable: true }, [paths.nextKey]: { unreadable: true }, [paths.nextPub]: { unreadable: true } });
  const plan = planVmLogKey(config, { ...facts, keyMatches: null }, "ensure");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /without root/);
});

test("HRLY-R8: --check is read-only: fine when nothing is to do, prints the fingerprint", () => {
  const plan = planVmLogKey(config, done(), "check");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /SHA256:abc/);
});

test("HRLY-R8: --check reports what isn't right as stops, never as actions", () => {
  const plan = planVmLogKey(config, withPaths(done(), { [paths.key]: file("factory", 0o644) }), "check");
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /id_ed25519/);
  const stale = planVmLogKey(config, { ...done(), pin: { path: PIN_PATH, text: PIN.replace("PinPin", "NewNew") } }, "check");
  assert.match(stale.stops.join("\n"), /known_hosts/);
  const published = planVmLogKey(config, withTexts(done(), { published: `${NEXT} nbs-log-copy:shop\n` }), "check");
  assert.match(published.stops.join("\n"), /shop\.pub/);
  const none = planVmLogKey(config, fresh(), "check");
  assert.match(none.stops.join("\n"), /id_ed25519/);
  assert.deepEqual(none.actions, []);
  const noRoot = planVmLogKey(config, withPaths(done(), { [paths.dir]: { unreadable: true } }), "check");
  assert.match(noRoot.stops.join("\n"), /root/);
});

test("HRLY-R8, HRLY-D6: --rotate, first run: the next key is made next to the current one and published; the current one stays", () => {
  const plan = planVmLogKey(config, done(), "rotate");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["generateKey", "publishKey"]);
  assert.deepEqual(plan.actions[0], { type: "generateKey", path: paths.nextKey, comment: "nbs-log-copy:shop" });
  assert.deepEqual(plan.actions[1], { type: "publishKey", source: paths.nextPub, target: paths.publishedNext, project: "shop" });
  assert.match(plan.notes.join("\n"), /provision-vm shop.*--rotate/s);
});

const rotating = () =>
  withTexts(withPaths(done(), { [paths.nextKey]: file("factory", 0o600), [paths.nextPub]: file("factory", 0o644), [paths.publishedNext]: file("root", 0o644) }), {
    nextPub: `${NEXT} x\n`,
    publishedNext: publicKeyLine(NEXT, "shop"),
  });

test("HRLY-R8, HRLY-D6: --rotate, second run: a login with the next key first, then it becomes the current key", () => {
  const plan = planVmLogKey(config, { ...rotating(), nextMatches: true }, "rotate");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["testLogin", "promoteKey", "publishKey", "removeFile"]);
  assert.deepEqual(plan.actions[0], { type: "testLogin", name: "nbs-shop", key: paths.nextKey, knownHostsFile: paths.knownHosts, address: "192.168.122.50" });
  assert.deepEqual(plan.actions[1], { type: "promoteKey", from: paths.nextKey, to: paths.key });
  assert.deepEqual(plan.actions[2], { type: "publishKey", source: paths.pub, target: paths.published, project: "shop" });
  assert.deepEqual(plan.actions[3], { type: "removeFile", path: paths.publishedNext });
  assert.match(plan.notes.join("\n"), /provision-vm shop/);
});

test("HRLY-R8, HRLY-D6: --rotate's second run needs the running VM and its pinned host key: otherwise it stops, the current key kept", () => {
  const off = planVmLogKey(config, { ...rotating(), nextMatches: true, vm: { running: false, address: null } }, "rotate");
  assert.match(off.stops.join("\n"), /nbs-shop is not running/);
  assert.deepEqual(off.actions, []);
  const noPin = planVmLogKey(config, { ...rotating(), nextMatches: true, pin: { path: PIN_PATH, text: null } }, "rotate");
  assert.ok(noPin.stops.length);
});

test("HRLY-R8, HRLY-D6: --rotate, second run: a next key that doesn't match its public half, or half a next key, stops; the current key kept", () => {
  const mismatch = planVmLogKey(config, { ...rotating(), nextMatches: false }, "rotate");
  assert.match(mismatch.stops.join("\n"), /id_ed25519\.next/);
  assert.deepEqual(mismatch.actions, []);
  const half = planVmLogKey(config, withPaths({ ...rotating(), nextMatches: true }, { [paths.nextPub]: missing }), "rotate");
  assert.match(half.stops.join("\n"), /id_ed25519\.next/);
  assert.deepEqual(half.actions, []);
});

test("HRLY-R8, HRLY-D6: --rotate with the next key made but not published yet publishes it again instead of logging in", () => {
  const facts = withTexts(withPaths({ ...rotating(), nextMatches: true }, { [paths.publishedNext]: missing }), { publishedNext: null });
  const plan = planVmLogKey(config, facts, "rotate");
  assert.deepEqual(types(plan), ["publishKey"]);
  assert.equal(plan.actions[0].target, paths.publishedNext);
});

test("HRLY-R8, HRLY-D6: an interrupted promotion (private key renamed, next public half left) is finished, never a stop", () => {
  const interrupted = () =>
    withTexts(withPaths(done(), { [paths.nextPub]: file("factory", 0o644), [paths.publishedNext]: file("root", 0o644) }), { nextPub: `${NEXT} x\n`, publishedNext: publicKeyLine(NEXT, "shop") });
  for (const mode of ["ensure", "rotate"]) {
    const plan = planVmLogKey(config, { ...interrupted(), keyMatches: false, keyMatchesNextPub: true }, mode);
    assert.deepEqual(plan.stops, [], mode);
    assert.deepEqual(plan.actions, [
      { type: "finishPromote", from: paths.nextPub, to: paths.pub },
      { type: "publishKey", source: paths.pub, target: paths.published, project: "shop" },
      { type: "removeFile", path: paths.publishedNext },
    ]);
  }
  const unproven = planVmLogKey(config, { ...interrupted(), keyMatches: false, keyMatchesNextPub: false }, "ensure");
  assert.ok(unproven.stops.length, "the current private key doesn't give the next half: stop");
  assert.deepEqual(unproven.actions, []);
});

test("HRLY-R8, HRLY-D6: --rotate before any key exists stops: run without it first", () => {
  const plan = planVmLogKey(config, fresh(), "rotate");
  assert.match(plan.stops.join("\n"), /no key yet/);
});

test("HRLY-R8: while a rotation is under way, a plain run keeps both keys and says what is left to do", () => {
  const plan = planVmLogKey(config, { ...rotating(), nextMatches: true }, "ensure");
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /rotation/);
});

test("HRLY-R8: a published next half without its key (an interrupted rotation) is removed", () => {
  const plan = planVmLogKey(config, withTexts(withPaths(done(), { [paths.publishedNext]: file("root", 0o644) }), { publishedNext: publicKeyLine(NEXT, "shop") }), "ensure");
  assert.deepEqual(plan.actions, [{ type: "removeFile", path: paths.publishedNext }]);
});

test("HRLY-R8: --remove deletes a removed project's folder and published halves, and refuses a declared project", () => {
  const removed = { ...rotating(), projectName: "gone" };
  const gone = logKeyPaths("gone");
  const facts = { ...removed, paths: Object.fromEntries(Object.entries(removed.paths).map(([path, value]) => [path.replace("shop", "gone"), value])) };
  const plan = planVmLogKey(config, facts, "remove");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [
    { type: "removeTreeAsFactory", path: gone.dir },
    { type: "removeFile", path: gone.published },
    { type: "removeFile", path: gone.publishedNext },
  ]);
  const nothing = planVmLogKey(config, { ...fresh(), projectName: "gone", paths: Object.fromEntries(Object.keys(fresh().paths).map((path) => [path.replace("shop", "gone"), missing])) }, "remove");
  assert.deepEqual(nothing.actions, []);
  const declared = planVmLogKey(config, done(), "remove");
  assert.match(declared.stops.join("\n"), /shop is still declared/);
  assert.deepEqual(declared.actions, []);
});

test("HRLY-R8: every new action has a line in the printed plan", () => {
  const all = [
    ...planVmLogKey(config, fresh(), "ensure").actions,
    ...planVmLogKey(config, { ...rotating(), nextMatches: true }, "rotate").actions,
    { type: "removeTreeAsFactory", path: paths.dir },
  ];
  for (const action of all) assert.ok(describeAction(action).length > 10, action.type);
  assert.match(describeAction({ type: "testLogin", name: "nbs-shop", key: paths.nextKey, knownHostsFile: paths.knownHosts, address: "192.168.122.50" }), /as factory/);
});

test("HRLY-R8: without root, the shared folders that can't be read are a note, never planned as missing", () => {
  const plan = planVmLogKeyFolders(withPaths(fresh(), { [VM_KEYS_DIR]: { unreadable: true }, [PUBLISHED_KEYS_DIR]: dir("root", 0o755) }));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /without root/);
});
