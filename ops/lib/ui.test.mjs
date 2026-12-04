import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { DEFAULT_UI_PORT, SECURITY_HEADERS, authorizeRequest, escapeHtml, hostAllowed, parseBareBranches, renderHome } from "./ui.mjs";

test("UI-R1: parses nbs ui, on port 8738 by default", () => {
  const parsed = parseCommandLine(["ui"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "ui");
  assert.equal(parsed.port, DEFAULT_UI_PORT);
  assert.equal(DEFAULT_UI_PORT, 8738);
});

test("UI-R1: --port and --host are taken", () => {
  const parsed = parseCommandLine(["ui", "--port", "9000", "--host", "box"]);
  assert.equal(parsed.port, 9000);
  assert.equal(parsed.host, "box");
});

test("UI-R1: a bad port, a target, a dry run, or --port on another command are refused", () => {
  for (const args of [["ui", "--port", "0"], ["ui", "--port", "70000"], ["ui", "--port", "80a"], ["ui", "shop"], ["ui", "--dry-run"], ["start", "shop", "--port", "9000"]]) {
    const parsed = parseCommandLine(args);
    assert.equal(parsed.ok, false, JSON.stringify(args));
    assert.match(parsed.error, /\S/);
  }
});

test("UI-R2: only a Host naming the local machine on the server's port is served", () => {
  assert.equal(hostAllowed("127.0.0.1:8738", 8738), true);
  assert.equal(hostAllowed("localhost:8738", 8738), true);
  for (const host of [undefined, "", "127.0.0.1", "localhost", "127.0.0.1:9000", "evil.example:8738", "localhost.evil.example:8738", "127.0.0.1.nip.io:8738", "[::1]:8738"]) {
    assert.equal(hostAllowed(host, 8738), false, String(host));
  }
});

test("UI-R3: HTML special characters are escaped", () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});

test("UI-R3: the branches waiting in a bare repo are read from for-each-ref, main left out", () => {
  assert.deepEqual(parseBareBranches("refs/heads/main\nrefs/heads/feat/a\nrefs/heads/fix/b\n"), ["feat/a", "fix/b"]);
  assert.deepEqual(parseBareBranches(""), []);
});

const facts = {
  hostName: "box",
  memAvailableKiB: 8 * 1024 * 1024,
  factory: { baseImage: true },
  projects: [
    { name: "shop", github: "me/shop", memoryGiB: 4, domainState: "running", branches: ["feat/a", "fix/b"] },
    { name: "blog", github: "me/blog", memoryGiB: 2, domainState: null, branches: null, branchesError: "permission denied" },
  ],
};

test("UI-R3: the home page lists every declared project with its VM state, memory and waiting branches", () => {
  const page = renderHome(facts);
  assert.match(page, /^<!DOCTYPE html>/);
  for (const text of ["shop", "me/shop", "running", "feat/a", "fix/b", "blog", "me/blog", "permission denied", "box"]) assert.match(page, new RegExp(text.replace("/", "\\/")), text);
  assert.match(page, /4 GiB/);
  assert.match(page, /8(\.0)? GiB/);
});

test("UI-R3: a VM that doesn't exist, or libvirt that can't be read, is shown as such", () => {
  const page = renderHome({ ...facts, projects: [{ name: "blog", github: "me/blog", memoryGiB: 2, domainState: null, branches: [] }, { name: "shop", github: "me/shop", memoryGiB: 4, domainState: null, domainError: "permission denied on libvirt-sock", branches: [] }] });
  assert.match(page, /no VM/i);
  assert.match(page, /permission denied on libvirt-sock/);
});

test("UI-R3: the factory line says whether a base image exists, or why the pool can't be read", () => {
  assert.match(renderHome({ ...facts, factory: { baseImage: false } }), /no base image/i);
  assert.match(renderHome({ ...facts, factory: { baseImage: null, poolError: "failed to get pool 'default'" } }), /failed to get pool &#39;default&#39;/);
  assert.match(renderHome({ ...facts, memAvailableKiB: null }), /unknown|can't be read/i);
});

test("UI-R3: no project declared points to the host's config file", () => {
  assert.match(renderHome({ ...facts, projects: [] }), /config\/hosts\/box\.json/);
});

test("UI-R3: every value from the host is escaped in the page", () => {
  const page = renderHome({ ...facts, projects: [{ name: "shop", github: "me/shop", memoryGiB: 4, domainState: null, domainError: "<script>x</script>", branches: null, branchesError: "<img src=x>" }] });
  assert.doesNotMatch(page, /<script>x/);
  assert.doesNotMatch(page, /<img src=x>/);
});

test("UI-R3: the home page has no form or button yet: it only reads (UI-S1)", () => {
  assert.doesNotMatch(renderHome(facts), /<form|<button/);
});

const SECRET = "s3cr3t-value-0123456789abcdef";

test("UI-R11: opening the printed address sets the secret as a strict, HttpOnly cookie and redirects home", () => {
  const answer = authorizeRequest({ url: `/?key=${SECRET}`, cookie: undefined, secret: SECRET });
  assert.equal(answer.kind, "login");
  assert.equal(answer.location, "/");
  assert.match(answer.setCookie, new RegExp(`=${SECRET}`));
  for (const flag of [/HttpOnly/, /SameSite=Strict/, /Path=\//]) assert.match(answer.setCookie, flag);
});

test("UI-R11: a request with the cookie is served; one without it, or with a wrong one, is refused with 401", () => {
  const cookieName = authorizeRequest({ url: `/?key=${SECRET}`, secret: SECRET }).setCookie.split("=")[0];
  assert.equal(authorizeRequest({ url: "/", cookie: `other=1; ${cookieName}=${SECRET}`, secret: SECRET }).kind, "ok");
  for (const cookie of [undefined, "", `${cookieName}=wrong`, `${cookieName}=${SECRET}x`, `x${cookieName}=${SECRET}`]) {
    const answer = authorizeRequest({ url: "/", cookie, secret: SECRET });
    assert.equal(answer.kind, "refuse", String(cookie));
    assert.equal(answer.status, 401);
  }
  assert.equal(authorizeRequest({ url: "/?key=wrong", secret: SECRET }).kind, "refuse");
  assert.equal(authorizeRequest({ url: "/?key=wrong", secret: SECRET }).status, 401);
});

test("UI-R12: every response forbids framing, caching and referrers, and limits what a page may load", () => {
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.equal(SECURITY_HEADERS["Content-Security-Policy"], "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
  assert.equal(SECURITY_HEADERS["Cache-Control"], "no-store");
  assert.equal(SECURITY_HEADERS["Referrer-Policy"], "no-referrer");
});
