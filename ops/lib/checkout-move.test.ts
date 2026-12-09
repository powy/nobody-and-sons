import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutArgStops, checkoutOfLink, configPathsUnder, parseCheckoutArgs, planCheckoutMoves, worktreeOfRecord } from "./checkout-move.ts";

// LAY-R8, LAY-Q5 (by: user), LAY-S5c: the user's checkouts into projects/<project>-ws/<project>/, then `git worktree
// repair` so their worktrees still find them. Run as the user (the checkouts are the user's, never root's). The old
// layout doesn't know where a checkout is (checkoutPath is null there): the user names each one, --checkout <p>=<path>.
// The move is recorded right after its rename (LAY-D9): the repair that follows changes the worktrees' links, so a
// resume never relies on the copy still matching; the repair is repeated on its own while a worktree points elsewhere.
const config = { hostName: "box", root: "/srv/nobody-and-sons", layout: "split", projects: [{ name: "shop" }, { name: "blog" }] };
const old = "/home/me/src/shop";
const target = "/srv/nobody-and-sons/projects/shop-ws/shop";
const ws = "/srv/nobody-and-sons/projects/shop-ws";
const recordPath = "/srv/nobody-and-sons/nbs-instance/state/moved-from.json";
const record = (moved: string[] = []) => JSON.stringify({ from: "/srv/nbs", moved });
const recordAction = (moved: string[], description = "the moves finished") => ({ type: "writeUserFile", path: recordPath, content: `${JSON.stringify({ from: "/srv/nbs", moved })}\n`, description });

// One checkout's facts before its move: the main checkout at its old place, on the target's filesystem, one worktree
// outside it (the CONTRIBUTING.md convention, ../worktrees/<name>) pointing at it, clean. points: the checkout its .git
// file names (the folder holding the .git it points into).
const outside = { id: "fix-cart", path: "/home/me/src/worktrees/fix-cart", exists: true, writable: true, locked: false, dirty: false, points: old };
const nested = { id: "try", path: `${old}/.worktrees/try`, exists: true, writable: true, locked: false, dirty: true, points: old };
const mainSource = (dev = 1) => ({ exists: true, kind: "dir", dev, bytes: 1000, git: "main" });
const before = (over: Record<string, unknown> = {}) => ({
  source: mainSource(),
  target: { exists: false },
  targetDev: 1,
  targetFree: 10 ** 9,
  leftover: false,
  matches: false,
  workspace: { exists: true, kind: "dir" },
  worktreesFolder: { exists: true, kind: "dir" },
  worktrees: [outside],
  configPaths: [],
  ...over,
});
const facts = (observed: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ from: "/srv/nbs", record: record(), checkouts: { shop: old }, observed: { shop: observed }, ...over });
const types = (plan: { actions: Array<Record<string, unknown>> }) => plan.actions.map((action) => action.type);
const notes = (plan: { notes: string[] }) => plan.notes.join("\n");

test("LAY-R8, LAY-S5c: --checkout <project>=<path>: parsed per project; refused when not a declared project, not a plain absolute path, given twice, or overlapping the new root's project folder", () => {
  assert.deepEqual(parseCheckoutArgs(["shop=/home/me/src/shop", "blog=/home/me/blog"]), { shop: "/home/me/src/shop", blog: "/home/me/blog" });
  assert.deepEqual(checkoutArgStops(config, ["shop=/home/me/src/shop"]), []);
  const stopped = (args: string[], pattern: RegExp) => assert.match(checkoutArgStops(config, args).join("\n"), pattern, args.join(" "));
  stopped(["shop"], /--checkout shop: give <project>=<path>/);
  stopped(["cart=/home/me/cart"], /cart is not a project of this host/);
  stopped(["shop=src/shop"], /plain absolute path/);
  stopped(["shop=/home/me/../me/shop"], /plain absolute path/);
  stopped(["shop=/home/me/a", "shop=/home/me/b"], /--checkout shop is given twice/);
  // Already in place, or overlapping the place it goes: nothing to move, or a move into itself.
  stopped([`shop=${target}`], /already in place: drop --checkout shop/);
  stopped([`shop=${ws}`], /overlaps/);
  stopped([`shop=${target}/sub`], /overlaps/);
  stopped(["shop=/srv/nobody-and-sons"], /overlaps/);
});

test("LAY-R8, LAY-S5c: on one filesystem, the checkout renamed into projects/<p>-ws/<p>/, the move recorded, then git worktree repair from there; editors and the worktrees left outside named", () => {
  const plan = planCheckoutMoves(config, facts(before()));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [
    { type: "renamePath", from: old, to: target },
    recordAction([target]),
    { type: "repairWorktrees", checkout: target, paths: ["/home/me/src/worktrees/fix-cart"] },
  ]);
  assert.match(notes(plan), /Editors and shells open in \/home\/me\/src\/shop still point there: reopen them in/);
  assert.match(notes(plan), /\/home\/me\/src\/worktrees\/fix-cart stays where it is \(repaired\): git worktree move/);
});

test("LAY-R8, LAY-S5c: a worktree inside the checkout moves with it: its two links (its .git file, the checkout's record of it) rewritten to the new place before the repair; its uncommitted changes move with it", () => {
  const plan = planCheckoutMoves(config, facts(before({ worktrees: [outside, nested] })));
  assert.deepEqual(plan.stops, [], "nothing breaks: no stop for its uncommitted changes");
  assert.deepEqual(types(plan), ["renamePath", "writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  assert.deepEqual(plan.actions[2], { type: "relinkWorktrees", checkout: target, worktrees: [{ id: "try", path: `${target}/.worktrees/try` }] });
  assert.deepEqual(plan.actions[3], { type: "repairWorktrees", checkout: target, paths: ["/home/me/src/worktrees/fix-cart"] }, "only the worktrees outside: the nested one is relinked");
});

test("LAY-R8, LAY-S5c: across filesystems, a copy, its check (git included) and a rename, then the record; a nested worktree's links rewritten in the copy before any repair (git's repair, run from a copy, would rewrite the old copy's links); the old copy left and named", () => {
  const plan = planCheckoutMoves(config, facts(before({ source: mainSource(2), stagingDev: 1, worktrees: [outside, nested] })));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["copyTree", "checkCopy", "renamePath", "writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  assert.deepEqual(plan.actions[0], { type: "copyTree", from: old, to: `${target}.nbs-new` });
  assert.deepEqual(plan.actions[1], { type: "checkCopy", from: old, to: `${target}.nbs-new`, git: true });
  assert.deepEqual(plan.actions[4], { type: "relinkWorktrees", checkout: target, worktrees: [{ id: "try", path: `${target}/.worktrees/try` }] });
  // Review of the LAY-S5c tests, m1: the old copy left: commits made there are not in the target.
  assert.match(notes(plan), /\/home\/me\/src\/shop is left \(another filesystem: copied, not moved\)/);
  assert.match(notes(plan), /don't work in \/home\/me\/src\/shop: commits made there won't be in \/srv\/nobody-and-sons\/projects\/shop-ws\/shop; its records still name your worktrees/);
  assert.match(notes(plan), /rm -rf \/home\/me\/src\/shop once you have checked/);
  const full = planCheckoutMoves(config, facts(before({ source: mainSource(2), stagingDev: 1, targetFree: 1050 })));
  assert.match(full.stops.join("\n"), /1050 bytes free .* 1100 needed/);
  assert.deepEqual(full.actions, []);
});

test("LAY-R8 (found by LAY-S6): on a new root install-host hasn't touched, projects/ is made first (the user's, 755, as install-host makes it), before the workspace; a projects/ that isn't a folder stops", () => {
  const plan = planCheckoutMoves(config, facts(before({ projectsFolder: { exists: false }, workspace: { exists: false }, worktreesFolder: { exists: false } })));
  assert.deepEqual(plan.actions.slice(0, 3), [
    { type: "makeUserDir", path: "/srv/nobody-and-sons/projects", mode: 0o755 },
    { type: "makeUserDir", path: ws, mode: 0o755 },
    { type: "makeUserDir", path: `${ws}/worktrees`, mode: 0o755 },
  ]);
  assert.deepEqual(planCheckoutMoves(config, facts(before({ projectsFolder: { exists: true, kind: "dir" } }))).actions.filter((action) => action.path === "/srv/nobody-and-sons/projects"), []);
  assert.match(planCheckoutMoves(config, facts(before({ projectsFolder: { exists: true, kind: "symlink" } }))).stops.join("\n"), /\/srv\/nobody-and-sons\/projects is not a folder/);
});

test("LAY-R8, LAY-S5c: the workspace folder and its worktrees/ made as add-project makes them (the user's, 755) when missing; a workspace that isn't a folder stops", () => {
  const plan = planCheckoutMoves(config, facts(before({ workspace: { exists: false }, worktreesFolder: { exists: false } })));
  assert.deepEqual(plan.actions.slice(0, 2), [
    { type: "makeUserDir", path: ws, mode: 0o755 },
    { type: "makeUserDir", path: `${ws}/worktrees`, mode: 0o755 },
  ]);
  assert.match(planCheckoutMoves(config, facts(before({ workspace: { exists: true, kind: "symlink" } }))).stops.join("\n"), /projects\/shop-ws is not a folder/);
});

test("LAY-R8 (refuses a checkout with uncommitted changes in a worktree it would break, and names it), LAY-S5c: a worktree the repair can't reach or rewrite stops before any change, its uncommitted changes named", () => {
  const stops = (worktree: Record<string, unknown>) => {
    const plan = planCheckoutMoves(config, facts(before({ worktrees: [{ ...outside, ...worktree }] })));
    assert.deepEqual(plan.actions, [], "nothing moves");
    return plan.stops.join("\n");
  };
  assert.match(stops({ exists: false, dirty: "unknown" }), /worktree \/home\/me\/src\/worktrees\/fix-cart of shop is missing: the move can't repair it .*mount it, or git worktree prune/);
  // Review of the LAY-S5c tests, m2: prune skips a locked worktree.
  assert.match(stops({ exists: false, dirty: "unknown", locked: true }), /git worktree unlock \/home\/me\/src\/worktrees\/fix-cart/);
  assert.match(stops({ writable: false, dirty: true }), /fix-cart\/\.git can't be rewritten by you: the repair would fail and the worktree, which has uncommitted changes, would lose its checkout/);
  assert.match(stops({ writable: false, dirty: false }), /fix-cart\/\.git can't be rewritten by you/);
});

test("LAY-R8, LAY-S5c: stops before any change: not a git checkout, a linked worktree given instead of the main checkout, a link, a leftover copy, a target with other content", () => {
  const stops = (over: Record<string, unknown>) => planCheckoutMoves(config, facts(before(over))).stops.join("\n");
  assert.match(stops({ source: { ...mainSource(), git: "none" } }), /\/home\/me\/src\/shop is not a git checkout/);
  assert.match(stops({ source: { ...mainSource(), git: "linked" } }), /\/home\/me\/src\/shop is a linked worktree, not the main checkout: give the main checkout/);
  assert.match(stops({ source: { exists: true, kind: "symlink", dev: 1, bytes: 1, git: "none" } }), /is not a folder \(a link\?\)/);
  assert.match(stops({ leftover: true }), /projects\/shop-ws\/shop\.nbs-new is left from an interrupted copy: remove it \(rm -rf/);
  assert.doesNotMatch(stops({ leftover: true }), /sudo/, "the user's own folder: no sudo");
  assert.match(stops({ target: { exists: true, kind: "dir" }, matches: false }), /projects\/shop-ws\/shop exists with other content and is not recorded as moved/);
});

test("LAY-R8, LAY-S5c, LAY-D9: resumable without relying on the copy still matching: renamed, not recorded; recorded, links not yet repaired (repeated on its own); repaired; a second run plans nothing", () => {
  const there = { exists: true, kind: "dir", git: "main" };
  const nestedAfter = { ...nested, path: `${target}/.worktrees/try` };
  // Renamed (one filesystem), interrupted before the record: recorded now, then relinked and repaired.
  const renamed = planCheckoutMoves(config, facts(before({ source: { exists: false }, target: there, worktrees: [outside, nestedAfter] })));
  assert.deepEqual(renamed.stops, []);
  assert.deepEqual(types(renamed), ["writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  // Copied and renamed (another filesystem), interrupted before the record: the copy still matches the old one.
  const copied = planCheckoutMoves(config, facts(before({ target: there, matches: true, worktrees: [outside, nestedAfter] })));
  assert.deepEqual(types(copied), ["writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  // Recorded, the links not yet changed (or changed since, by the relink: the copy no longer matches): only the links.
  const recorded = planCheckoutMoves(config, facts(before({ target: there, matches: false, worktrees: [outside, nestedAfter] }), { record: record([target]) }));
  assert.deepEqual(recorded.stops, []);
  assert.deepEqual(types(recorded), ["relinkWorktrees", "repairWorktrees"]);
  assert.match(notes(recorded), /projects\/shop-ws\/shop: already moved: the old copy left at \/home\/me\/src\/shop/);
  // Relinked, the outside one not yet repaired: the repair alone.
  const half = planCheckoutMoves(config, facts(before({ target: there, worktrees: [outside, { ...nestedAfter, points: target }] }), { record: record([target]) }));
  assert.deepEqual(types(half), ["repairWorktrees"]);
  // Every worktree pointing at the target, recorded: nothing.
  const done = planCheckoutMoves(config, facts(before({ source: { exists: false }, target: there, worktrees: [{ ...outside, points: target }, { ...nestedAfter, points: target }] }), { record: record([target]) }));
  assert.deepEqual(done.stops, []);
  assert.deepEqual(done.actions, [], "a second run plans nothing");
});

test("LAY-R8, LAY-S5c (review m5): the checkout's own config naming a path under the old checkout (core.hooksPath, include.path…) gets a note", () => {
  const plan = planCheckoutMoves(config, facts(before({ configPaths: [{ key: "core.hooksPath", value: `${old}/tools/hooks` }] })));
  assert.deepEqual(plan.stops, []);
  assert.match(notes(plan), /core\.hooksPath names \/home\/me\/src\/shop\/tools\/hooks, under the old place: change it \(git config core\.hooksPath …\) once moved/);
});

test("LAY-R8, LAY-S5c: a project without --checkout: nothing moved, a note when its checkout isn't in place; the record's rules as the other moves (another root's stops; written before a move when missing)", () => {
  const none = planCheckoutMoves(config, { from: "/srv/nbs", record: record(), checkouts: {}, observed: { shop: { target: { exists: false } }, blog: { target: { exists: true, kind: "dir" } } } });
  assert.deepEqual(none.stops, []);
  assert.deepEqual(none.actions, []);
  assert.match(notes(none), /shop's checkout isn't moved: give --checkout shop=<path>, or clone it into \/srv\/nobody-and-sons\/projects\/shop-ws\/shop/);
  assert.doesNotMatch(notes(none), /blog's checkout/, "blog's is in place");
  assert.match(planCheckoutMoves(config, facts(before(), { record: JSON.stringify({ from: "/srv/other", moved: [] }) })).stops.join("\n"), /\/srv\/other/);
  const first = planCheckoutMoves(config, facts(before(), { record: null }));
  assert.deepEqual(first.actions[0], recordAction([], "the old root, before any move"));
  assert.match(planCheckoutMoves({ ...config, layout: undefined }, facts(before())).stops.join("\n"), /layout/);
});

test("LAY-R8, LAY-S5c (arbiter, round 2): a nested worktree counts as relinked only when both its links name the target: its .git file, and the checkout's record of it (backlink)", () => {
  const there = { exists: true, kind: "dir", git: "main" };
  const nestedAt = (over: Record<string, unknown>) => ({ ...nested, path: `${target}/.worktrees/try`, ...over });
  const recorded = (worktree: Record<string, unknown>) => planCheckoutMoves(config, facts(before({ source: { exists: false }, target: there, worktrees: [worktree] }), { record: record([target]) }));
  // The record written first, then the .git file: interrupted between the two, the .git file still names the old place.
  assert.deepEqual(types(recorded(nestedAt({ points: old, backlink: `${target}/.worktrees/try` }))), ["relinkWorktrees"]);
  // The .git file names the target, the record still the old place: relinked again.
  assert.deepEqual(types(recorded(nestedAt({ points: target, backlink: `${old}/.worktrees/try` }))), ["relinkWorktrees"]);
  assert.deepEqual(recorded(nestedAt({ points: target, backlink: `${target}/.worktrees/try` })).actions, [], "both name the target: done");
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, B1): an old checkout reached through a link (git records real paths: a nested worktree would not be seen as nested) stops, naming the real path", () => {
  const plan = planCheckoutMoves(config, facts(before({ source: { ...mainSource(), real: "/data/me/src/shop" }, worktrees: [outside, nested] })));
  assert.match(plan.stops.join("\n"), /\/home\/me\/src\/shop is reached through a link: give the real path: \/data\/me\/src\/shop/);
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(planCheckoutMoves(config, facts(before({ source: { ...mainSource(), real: old } }))).stops, [], "its own real path: no stop");
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, B2): a worktree's links read as absolute or relative (git >= 2.48, worktree.useRelativePaths): the record resolved against its own folder, the .git file against the worktree's; an empty record is no path", () => {
  const records = `${old}/.git/worktrees`;
  assert.equal(worktreeOfRecord(`${records}/try`, `${old}/.worktrees/try/.git\n`), `${old}/.worktrees/try`);
  assert.equal(worktreeOfRecord(`${records}/try`, "../../../.worktrees/try/.git\n"), `${old}/.worktrees/try`);
  assert.equal(worktreeOfRecord(`${records}/fix-cart`, "../../../../worktrees/fix-cart/.git"), "/home/me/src/worktrees/fix-cart");
  assert.equal(worktreeOfRecord(`${records}/try`, "\n"), null);
  assert.equal(checkoutOfLink("/home/me/src/worktrees/fix-cart", "fix-cart", `gitdir: ${old}/.git/worktrees/fix-cart\n`), old);
  assert.equal(checkoutOfLink("/home/me/src/worktrees/fix-cart", "fix-cart", "gitdir: ../../shop/.git/worktrees/fix-cart\n"), old);
  assert.equal(checkoutOfLink(`${old}/.worktrees/try`, "try", "gitdir: ../../.git/worktrees/try"), old);
  assert.equal(checkoutOfLink(`${old}/.worktrees/try`, "try", "gitdir: /elsewhere/.git/modules/try"), null, "not a worktree link of that id");
  assert.equal(checkoutOfLink(`${old}/.worktrees/try`, "try", ""), null);
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, minor): a worktree whose record (.git/worktrees/<id>/gitdir) is empty stops: git can't find it, the repair would leave it", () => {
  const plan = planCheckoutMoves(config, facts(before({ worktrees: [outside, { id: "lost", path: null, emptyRecord: true, exists: false, writable: false, dirty: "unknown", points: null }] })));
  assert.match(plan.stops.join("\n"), /worktree lost of shop: its record \.git\/worktrees\/lost\/gitdir is empty/);
  assert.deepEqual(plan.actions, []);
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, minor): a submodule's checkout, or one whose repository is kept elsewhere (--separate-git-dir), is named as such and stops", () => {
  const stops = (git: string) => planCheckoutMoves(config, facts(before({ source: { ...mainSource(), git } }))).stops.join("\n");
  assert.match(stops("submodule"), /\/home\/me\/src\/shop is a submodule's checkout/);
  assert.match(stops("separate"), /\/home\/me\/src\/shop keeps its repository elsewhere \(--separate-git-dir\)/);
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, S3): for the user's own move, a folder it can't read says to fix its owner or remove it, never to run with sudo; a copy across filesystems stops on entries not the user's (cp -a can't keep their owner), a rename doesn't", () => {
  const unread = planCheckoutMoves(config, facts(before({ source: { unreadable: true } }))).stops.join("\n");
  assert.match(unread, /\/home\/me\/src\/shop can't be read by you: fix its owner \(sudo chown -R .*\/home\/me\/src\/shop\) or remove it/);
  assert.doesNotMatch(unread, /run with sudo/);
  const foreign = { ...mainSource(2), foreign: `${old}/build/root-owned.log` };
  const copy = planCheckoutMoves(config, facts(before({ source: foreign, stagingDev: 1 })));
  assert.match(copy.stops.join("\n"), /\/home\/me\/src\/shop\/build\/root-owned\.log is not yours: a copy made by you can't keep its owner/);
  assert.deepEqual(copy.actions, []);
  const rename = planCheckoutMoves(config, facts(before({ source: { ...foreign, dev: 1 } })));
  assert.deepEqual(rename.stops, [], "a rename keeps every owner");
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, S4): two --checkout values that are the same folder, or one inside the other, stop", () => {
  const stopped = (args: string[]) => checkoutArgStops(config, args).join("\n");
  assert.match(stopped(["shop=/home/me/src/shop", "blog=/home/me/src/shop"]), /--checkout blog=\/home\/me\/src\/shop overlaps --checkout shop=\/home\/me\/src\/shop/);
  assert.match(stopped(["shop=/home/me/src", "blog=/home/me/src/blog"]), /--checkout blog=\/home\/me\/src\/blog overlaps --checkout shop=\/home\/me\/src/);
  assert.match(stopped(["blog=/home/me/src/blog", "shop=/home/me/src"]), /overlaps/);
  assert.deepEqual(checkoutArgStops(config, ["shop=/home/me/src/shop", "blog=/home/me/src/shop-blog"]), [], "a shared prefix is not a folder inside another");
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, minor): the config naming the old place: values under it, and keys naming it (includeIf.gitdir:<old>/), from .git/config and config.worktree", () => {
  const listing = [`core.hookspath=${old}/tools/hooks`, "user.name=me", `includeif.gitdir:${old}/.path=/home/me/.gitconfig-work`, `core.sshcommand=ssh -i ${old}-key`].join("\n");
  assert.deepEqual(configPathsUnder(listing, old, "config"), [
    { key: "core.hookspath", value: `${old}/tools/hooks`, file: "config" },
    { key: `includeif.gitdir:${old}/.path`, value: "/home/me/.gitconfig-work", file: "config" },
  ]);
  const plan = planCheckoutMoves(config, facts(before({ configPaths: [{ key: `includeif.gitdir:${old}/.path`, value: "/home/me/.gitconfig-work", file: "config" }, { key: "core.hookspath", value: `${old}/hooks`, file: "config.worktree" }] })));
  assert.match(notes(plan), /includeif\.gitdir:\/home\/me\/src\/shop\/\.path names the old place in its key: rename it once moved/);
  assert.match(notes(plan), /core\.hookspath names \/home\/me\/src\/shop\/hooks, under the old place: change it \(git config --worktree core\.hookspath …\)/);
});
