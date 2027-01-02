import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { DEFAULT_UI_PORT, SECURITY_HEADERS, UI_ADDRESS, authorizeRequest, escapeHtml, hostAllowed, parseBareBranches, refusalPage, renderHome, requestPath } from "./ui.mjs";

test("UI-R1, RMT-R1: parses nbs ui, on port 8738 by default, not in the foreground", () => {
  const parsed = parseCommandLine(["ui"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "ui");
  assert.equal(parsed.port, DEFAULT_UI_PORT);
  assert.equal(parsed.foreground, false);
  assert.equal(DEFAULT_UI_PORT, 8738);
});

test("UI-R1, RMT-R1: --foreground takes --port and --host", () => {
  const parsed = parseCommandLine(["ui", "--foreground", "--port", "9000", "--host", "box"]);
  assert.equal(parsed.port, 9000);
  assert.equal(parsed.foreground, true);
  assert.equal(parsed.host, "box");
});

test("UI-R1: a bad port, a target, a dry run, or --port on another command are refused", () => {
  for (const args of [["ui", "--port", "0"], ["ui", "--port", "70000"], ["ui", "--port", "80a"], ["ui", "shop"], ["ui", "--dry-run"], ["start", "shop", "--port", "9000"]]) {
    const parsed = parseCommandLine(args);
    assert.equal(parsed.ok, false, JSON.stringify(args));
    assert.match(parsed.error, /\S/);
  }
});

test("UI-R2, UI-D7: only a Host naming the server's own loopback address and port is served", () => {
  assert.equal(UI_ADDRESS, "127.8.7.38");
  assert.equal(hostAllowed("127.8.7.38:8738", 8738), true);
  for (const host of [undefined, "", "127.8.7.38", "127.8.7.38:9000", "127.0.0.1:8738", "localhost:8738", "evil.example:8738", "localhost.evil.example:8738", "127.8.7.38.nip.io:8738", "[::1]:8738"]) {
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

test("UI-R3, UI-R7: the home page's forms carry only the token, the action and the target: nothing that could ask for a real run", () => {
  const names = [...renderHome({ ...facts, formToken: "t" }).matchAll(/<input[^>]*name="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(names)].sort(), ["action", "target", "token"]);
});

test("RMT-R4: for a device that can only read, the home page shows the same facts, and no form, button or word about one", () => {
  const run = "2027-01-02T10-00-00-000Z_stop_shop_real.log";
  const page = renderHome({ ...facts, formToken: null, runs: [run] });
  for (const text of ["shop", "me/shop", "running", "feat/a", "fix/b", "permission denied", "box", `href="/runs/${run}"`, "No prune yet", "Reload to read again"]) assert.ok(page.includes(text), text);
  assert.doesNotMatch(page, /<form|<button|<input|Commands|dry run|New project|prepare review/i);
  assert.match(renderHome({ ...facts, formToken: "t" }), /Commands/);
});

const SECRET = "s3cr3t-value-0123456789abcdef";

test("UI-R11: opening the printed address sets the secret as a strict, HttpOnly cookie and redirects home", () => {
  const answer = authorizeRequest({ url: `/?key=${SECRET}`, cookie: undefined, secret: SECRET, port: 8738 });
  assert.equal(answer.kind, "login");
  assert.equal(answer.location, "/");
  assert.match(answer.setCookie, new RegExp(`=${SECRET}`));
  for (const flag of [/HttpOnly/, /SameSite=Strict/, /Path=\//]) assert.match(answer.setCookie, flag);
});

test("UI-R11: a request with the cookie is served; one without it, or with a wrong one, is refused with 401", () => {
  const cookieName = authorizeRequest({ url: `/?key=${SECRET}`, secret: SECRET, port: 8738 }).setCookie.split("=")[0];
  assert.equal(authorizeRequest({ url: "/", cookie: `other=1; ${cookieName}=${SECRET}`, secret: SECRET, port: 8738 }).kind, "ok");
  for (const cookie of [undefined, "", `${cookieName}=wrong`, `${cookieName}=${SECRET}x`, `x${cookieName}=${SECRET}`]) {
    const answer = authorizeRequest({ url: "/", cookie, secret: SECRET, port: 8738 });
    assert.equal(answer.kind, "refuse", String(cookie));
    assert.equal(answer.status, 401);
  }
  assert.equal(authorizeRequest({ url: "/?key=wrong", secret: SECRET }).kind, "refuse");
  assert.equal(authorizeRequest({ url: "/?key=wrong", secret: SECRET }).status, 401);
});

test("UI-R12: every response forbids framing, caching and referrers to other sites, and limits what a page may load", () => {
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.equal(SECURITY_HEADERS["Content-Security-Policy"], "default-src 'none'; style-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'");
  assert.equal(SECURITY_HEADERS["Cache-Control"], "no-store");
  assert.equal(SECURITY_HEADERS["Referrer-Policy"], "same-origin");
});

test("UI-R11: each port has its own cookie, so two servers never overwrite each other's", () => {
  const first = authorizeRequest({ url: `/?key=${SECRET}`, secret: SECRET, port: 8738 }).setCookie.split("=")[0];
  const second = authorizeRequest({ url: `/?key=${SECRET}`, secret: SECRET, port: 9000 }).setCookie.split("=")[0];
  assert.notEqual(first, second);
  assert.equal(authorizeRequest({ url: "/", cookie: `${first}=${SECRET}`, secret: SECRET, port: 9000 }).kind, "refuse");
});

test("UI-R11: a request target that can't be parsed is refused, never thrown", () => {
  for (const url of ["http://[", "//[", "http://a b/"]) {
    assert.equal(authorizeRequest({ url, cookie: undefined, secret: SECRET, port: 8738 }).kind, "refuse", url);
    assert.equal(requestPath(url), null, url);
  }
  assert.equal(requestPath("/?key=x"), "/");
});

test("UI-R2, UI-R11: refusal pages say what to do and hold no project data", () => {
  assert.match(refusalPage(401), /nbs ui/);
  // RMT-R1: as a service it has no terminal.
  for (const status of [401, 500]) assert.doesNotMatch(refusalPage(status), /the terminal where/);
  for (const status of [400, 404, 405, 421, 500]) assert.match(refusalPage(status), /^<!DOCTYPE html>/);
  assert.doesNotMatch(refusalPage(421), /<table/);
});
