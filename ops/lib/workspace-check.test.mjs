// Unit tests of the workspaces' trust check (spec docs/specs/WS-workspaces.md, WS-R6, slice WS-S2b).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkInstanceRecord, checkTraversable, checkTrustedFolder, parentsOf } from "./workspace-check.mjs";

const dir = (owner, group, mode) => ({ exists: true, kind: "dir", owner, group, mode });
const clean = () => ({
  "/": dir("root", "root", 0o755),
  "/home": dir("root", "root", 0o755),
  "/home/me": dir("me", "me", 0o750),
  "/home/me/work": dir("me", "me", 0o755),
});
const moved = { root: "/srv/nbs", libvirtPool: "nbs", workspacesRoot: "/home/me/work" };

test("WS-R6: a folder's chain is the folder and every parent, from /", () => {
  assert.deepEqual(parentsOf("/home/me/work/shop-ws"), ["/", "/home", "/home/me", "/home/me/work", "/home/me/work/shop-ws"]);
});

test("WS-R6: a clean chain passes, and a folder not created yet is fine when its parents are", () => {
  assert.deepEqual(checkTrustedFolder("/home/me/work", clean()), []);
  assert.deepEqual(checkTrustedFolder("/home/me/work/shop-ws", clean()), []);
});

test("WS-R6: a folder or parent owned by factory, writable by group factory or by others, or a link, stops, naming the folder and the reason", () => {
  const cases = [
    ["/home/me/work", dir("factory", "me", 0o755), /\/home\/me\/work.*owned by factory/],
    ["/home/me", dir("me", "factory", 0o770), /\/home\/me.*writable by group factory/],
    ["/home", dir("root", "root", 0o777), /\/home.*writable by others/],
    ["/home/me/work", { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 }, /\/home\/me\/work.*link/],
  ];
  for (const [path, observed, reason] of cases) {
    const stops = checkTrustedFolder("/home/me/work/shop-ws", { ...clean(), [path]: observed });
    assert.equal(stops.length, 1, path);
    assert.match(stops[0], reason);
  }
});

test("WS-R6: a group other than factory may write (the user's own group); a folder that can't be read stops", () => {
  assert.deepEqual(checkTrustedFolder("/home/me/work", { ...clean(), "/home/me/work": dir("me", "me", 0o775) }), []);
  assert.match(checkTrustedFolder("/home/me/work", { ...clean(), "/home/me": { unreadable: true } })[0], /\/home\/me.*cannot be checked/);
});

test("WS-R6: a missing parent stops (the workspaces' root is created by the user, never by a script)", () => {
  const { "/home/me/work": _, ...noRoot } = clean();
  assert.match(checkTrustedFolder("/home/me/work/shop-ws", noRoot)[0], /\/home\/me\/work.*does not exist/);
});

test("WS-R6: /etc/nbs/instance.json naming another checkout than <root>/nobody-and-sons-instance/data stops, naming both", () => {
  assert.deepEqual(checkInstanceRecord(moved, null), []);
  assert.deepEqual(checkInstanceRecord(moved, JSON.stringify({ path: "/home/me/work/nobody-and-sons-instance/data" })), []);
  const stops = checkInstanceRecord(moved, JSON.stringify({ path: "/srv/instance" }));
  assert.equal(stops.length, 1);
  assert.match(stops[0], /\/srv\/instance/);
  assert.match(stops[0], /\/home\/me\/work\/nobody-and-sons-instance\/data/);
  assert.match(checkInstanceRecord(moved, "not json")[0], /instance\.json/);
});

test("WS-R6: a sticky folder writable by others still stops (no exception for /tmp-like folders)", () => {
  assert.match(checkTrustedFolder("/home/me/work", { ...clean(), "/home": dir("root", "root", 0o1777) })[0], /\/home.*writable by others/);
});

test("WS-R3, WS-R6: factory and libvirt only pass through: every existing folder of the chain must be traversable by others (o+x)", () => {
  assert.deepEqual(checkTraversable("/home/me/work/shop-ws", { ...clean(), "/home/me": dir("me", "me", 0o751) }), []);
  const stops = checkTraversable("/home/me/work/shop-ws", clean());
  assert.equal(stops.length, 1);
  assert.match(stops[0], /\/home\/me.*chmod o\+x/);
  assert.match(stops[0], /factory/);
  assert.doesNotMatch(stops[0], /libvirt/, "WS-D13: the VMs' files are in the instance pool: libvirt never goes through a workspace");
});

test("WS-R6, WS-R9: the instance record is not checked in the old layout; a record without a string path stops", () => {
  assert.deepEqual(checkInstanceRecord({ root: "/srv/nbs", libvirtPool: "nbs" }, JSON.stringify({ path: "/srv/instance" })), []);
  assert.match(checkInstanceRecord(moved, JSON.stringify({ other: 1 }))[0], /instance\.json/);
  assert.match(checkInstanceRecord(moved, undefined)[0], /instance\.json.*cannot be read/);
});
