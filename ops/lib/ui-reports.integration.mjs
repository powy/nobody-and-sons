// Integration test of the interface's "prepare review" buttons (spec docs/specs/PRV-prepare-review.md, PRV-S3, PRV-R7):
// the server runs in this process with a stub in place of ops/nbs.mjs, which prints its arguments and, on a real
// review prepare, writes a report where nbs writes them (the reports folder given to the server). The whole path
// click → real run (PRV-D10) → the report's link → the report is exercised without a VM. Prerequisite: node on the PATH.
// Changes nothing outside the scratch folder; virsh and git reads for the home page fail harmlessly.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveUi } from "./ui-server.mjs";

const ADDRESS = "127.8.7.38";
let scratch;
let server;
let port;
let reports;
let cookie;
let token;

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-ui-reports-"));
  reports = join(scratch, "reviews");
  const stub = join(scratch, "nbs-stub.mjs");
  // A real review prepare writes one report per project it prepares, named as nbs names them.
  writeFileSync(
    stub,
    [
      'import { existsSync, mkdirSync, writeFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      'console.log("stub nbs: " + args.join(" "));',
      // Another prepare holding the lock (PRV-D6): this run is refused, and the other one writes its report meanwhile.
      `if (args[0] === "review" && args[1] === "prepare" && !args.includes("--dry-run") && existsSync(${JSON.stringify(join(scratch, "busy"))})) {`,
      `  mkdirSync(${JSON.stringify(reports)} + "/shop", { recursive: true }); writeFileSync(${JSON.stringify(reports)} + "/shop/2026-12-11T110000Z.md", "# the other run\\n");`,
      '  console.error("another review is being prepared"); process.exit(75);',
      "}",
      'if (args[0] === "review" && args[1] === "prepare" && !args.includes("--dry-run")) {',
      '  const projects = args[2] && !args[2].startsWith("--") ? [args[2]] : ["shop", "blog"];',
      `  const failing = existsSync(${JSON.stringify(join(scratch, "fail"))});`,
      `  for (const project of projects.filter((name) => !(failing && name === "blog"))) { mkdirSync(${JSON.stringify(reports)} + "/" + project, { recursive: true }); writeFileSync(${JSON.stringify(reports)} + "/" + project + "/2026-12-11T100000Z.md", "# Review: " + project + "\\n<b>not html</b>\\n"); }`,
      '  if (failing) { console.error("blog: cannot write"); process.exit(1); }',
      `  if (existsSync(${JSON.stringify(join(scratch, "killed"))})) process.kill(process.pid, "SIGTERM");`,
      "}",
      "",
    ].join("\n"),
  );
  port = await new Promise((resolve) => {
    const probe = createServer().listen(0, ADDRESS, () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  const config = { hostName: "box", root: join(scratch, "srv"), libvirtPool: "none", projects: [{ name: "shop", owner: "me", repo: "shop", vm: { memoryGiB: 1 } }, { name: "blog", owner: "me", repo: "blog", vm: { memoryGiB: 1 } }] };
  const lines = [];
  serveUi(config, { port, say: (line) => lines.push(line), complain: (line) => lines.push(line), nbsScript: stub, runs: join(scratch, "runs"), reports, handleSignals: false, onReady: (listening) => (server = listening) });
  while (!lines.some((line) => line.includes("?key="))) await new Promise((resolve) => setTimeout(resolve, 20));
  const key = lines.find((line) => line.includes("?key=")).match(/\?key=(\S+)/)[1];
  cookie = (await call({ path: `/?key=${key}` })).headers["set-cookie"][0].split(";")[0];
  token = (await call({})).body.match(/name="token" value="([^"]+)"/)[1];
});
after(() => {
  server?.close();
  rmSync(scratch, { recursive: true, force: true });
});

function call({ method = "GET", path = "/", body }) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: ADDRESS,
        port,
        method,
        path,
        headers: {
          host: `${ADDRESS}:${port}`,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body), origin: `http://${ADDRESS}:${port}`, "sec-fetch-site": "same-origin" } : {}),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const post = (fields) => call({ method: "POST", path: "/run", body: new URLSearchParams({ token, ...fields }).toString() });
const realToken = (page) => page.body.match(/name="real" value="([^"]+)"/)?.[1];

test("PRV-R7, PRV-D10: one click on prepare review runs it for real for that project and links the report it wrote; the link shows the report as plain text", { timeout: 15000 }, async () => {
  const page = await post({ action: "review-prepare", target: "shop" });
  assert.equal(page.status, 200);
  assert.match(page.body, /stub nbs: review prepare shop --host box/);
  assert.doesNotMatch(page.body, /--dry-run/);
  assert.equal(realToken(page), undefined, "nothing is left to run");
  assert.match(page.body, /<a href="\/reports\/shop\/2026-12-11T100000Z\.md">shop: 2026-12-11T100000Z\.md<\/a>/);
  const report = await call({ path: "/reports/shop/2026-12-11T100000Z.md" });
  assert.equal(report.status, 200);
  assert.match(report.headers["content-type"], /^text\/plain; charset=utf-8$/);
  // UI-R12: the interface's security headers.
  assert.equal(report.headers["x-content-type-options"], "nosniff");
  assert.equal(report.headers["cache-control"], "no-store");
  assert.equal(report.headers["x-frame-options"], "DENY");
  assert.match(report.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(report.body, "# Review: shop\n<b>not html</b>\n");
});

test("PRV-R7: prepare review for every project links each report the run wrote", { timeout: 15000 }, async () => {
  rmSync(reports, { recursive: true, force: true });
  const page = await post({ action: "review-prepare-all" });
  assert.match(page.body, /stub nbs: review prepare --host box/);
  for (const project of ["shop", "blog"]) assert.match(page.body, new RegExp(`<a href="/reports/${project}/2026-12-11T100000Z\\.md">`));
});

test("PRV-D10, UI-R7: a real prepare ends the other buttons' offers, as every real run does; those buttons keep their dry run first", { timeout: 15000 }, async () => {
  const dry = await post({ action: "stop", target: "shop" });
  assert.match(dry.body, /stub nbs: stop shop --dry-run --host box/);
  const real = realToken(dry);
  assert.ok(real, "no real-run form after a clean dry run");
  const prepared = await post({ action: "review-prepare", target: "shop" });
  assert.equal(prepared.status, 200);
  assert.match(prepared.body, /stub nbs: review prepare shop --host box/);
  assert.equal((await post({ real })).status, 403);
  // A prepare refused for its target (400) never starts: the offers stay.
  const kept = realToken(await post({ action: "stop", target: "shop" }));
  assert.equal((await post({ action: "review-prepare", target: "nope" })).status, 400);
  assert.equal((await post({ real: kept })).status, 200);
});

test("UI-R7, PRV-D10: a prepare refused as it would start (409) leaves the other buttons' offers", { timeout: 15000 }, async () => {
  const kept = realToken(await post({ action: "stop", target: "shop" }));
  assert.ok(kept, "no real-run form after a clean dry run");
  // A folder in the marker's place: no command is seen running, but the marker can't be taken (UI-D10).
  const marker = join(scratch, "runs", "running.json");
  mkdirSync(marker);
  try {
    assert.equal((await post({ action: "review-prepare", target: "shop" })).status, 409);
  } finally {
    rmSync(marker, { recursive: true, force: true });
  }
  assert.equal((await post({ real: kept })).status, 200);
});

test("UI-R7: a real run refused as it would start keeps its offer and the others", { timeout: 15000 }, async () => {
  const other = realToken(await post({ action: "stop", target: "blog" }));
  const offered = realToken(await post({ action: "stop", target: "shop" }));
  assert.ok(other && offered, "no real-run form after a clean dry run");
  const runs = join(scratch, "runs");
  const aside = join(scratch, "runs-aside");
  // A file in the place of the runs' folder: it can't be made.
  renameSync(runs, aside);
  writeFileSync(runs, "");
  try {
    assert.equal((await post({ real: offered })).status, 500);
  } finally {
    rmSync(runs);
    renameSync(aside, runs);
  }
  // A folder in the marker's place: the marker can't be taken (UI-D10).
  const marker = join(runs, "running.json");
  mkdirSync(marker);
  try {
    for (const real of [other, offered]) assert.equal((await post({ real })).status, 409);
  } finally {
    rmSync(marker, { recursive: true, force: true });
  }
  assert.equal((await post({ real: offered })).status, 200);
  assert.equal((await post({ real: other })).status, 403, "the real run that started ended the other offer");
});

test("PRV-R7: only a declared project's report is read: other paths, other files and other methods are refused", { timeout: 15000 }, async () => {
  mkdirSync(join(reports, "shop"), { recursive: true });
  writeFileSync(join(reports, "shop", "prepared.json"), "{}\n");
  writeFileSync(join(scratch, "secret.md"), "secret\n");
  for (const path of ["/reports/shop/prepared.json", "/reports/other/2026-12-11T100000Z.md", "/reports/shop/../../secret.md", "/reports/shop/2026-12-11T999999Z.md", "/reports/shop", "/reports/"]) {
    const answer = await call({ path });
    assert.equal(answer.status, 404, path);
    assert.doesNotMatch(answer.body, /secret|\{\}/, path);
  }
  assert.equal((await call({ method: "POST", path: "/reports/shop/2026-12-11T100000Z.md", body: "x=1" })).status, 405);
  // Without the session cookie: refused before any file is read (UI-R11).
  const saved = cookie;
  cookie = undefined;
  try {
    assert.equal((await call({ path: "/reports/shop/2026-12-11T100000Z.md" })).status, 401);
  } finally {
    cookie = saved;
  }
});

test("PRV-R7, PRV-D6 (review of PRV-S3's tests): a real run refused because another prepare runs (exit 75) links no report, not even the other run's", { timeout: 15000 }, async () => {
  rmSync(reports, { recursive: true, force: true });
  writeFileSync(join(scratch, "busy"), "");
  try {
    const page = await post({ action: "review-prepare", target: "shop" });
    assert.match(page.body, /another review is being prepared/);
    assert.doesNotMatch(page.body, /href="\/reports\//);
  } finally {
    rmSync(join(scratch, "busy"), { force: true });
  }
});

test("PRV-R6, PRV-R7: a real run that failed for one project (exit 1) still links the reports it wrote", { timeout: 15000 }, async () => {
  rmSync(reports, { recursive: true, force: true });
  writeFileSync(join(scratch, "fail"), "");
  try {
    const page = await post({ action: "review-prepare-all" });
    assert.match(page.body, /<a href="\/reports\/shop\/2026-12-11T100000Z\.md">/);
    assert.doesNotMatch(page.body, /href="\/reports\/blog\//, "only the report written");
  } finally {
    rmSync(join(scratch, "fail"), { force: true });
  }
});

test("PRV-D7 (review of PRV-S3): a report older than the run gets no link; a run killed after writing its report still links it", { timeout: 15000 }, async () => {
  rmSync(reports, { recursive: true, force: true });
  mkdirSync(join(reports, "blog"), { recursive: true });
  writeFileSync(join(reports, "blog", "2026-12-10T090000Z.md"), "# old\n");
  utimesSync(join(reports, "blog", "2026-12-10T090000Z.md"), new Date("2026-12-10T09:00:00Z"), new Date("2026-12-10T09:00:00Z"));
  writeFileSync(join(scratch, "killed"), "");
  try {
    const page = await post({ action: "review-prepare", target: "shop" });
    assert.match(page.body, /<a href="\/reports\/shop\/2026-12-11T100000Z\.md">/);
    assert.doesNotMatch(page.body, /2026-12-10T090000Z/);
  } finally {
    rmSync(join(scratch, "killed"), { force: true });
  }
});

test("PRV-R7 (review of PRV-S3): a report that exists but can't be read is said, never 'not found'", { timeout: 15000 }, async () => {
  if (process.getuid?.() === 0) return; // root reads any file
  mkdirSync(join(reports, "shop"), { recursive: true });
  const path = join(reports, "shop", "2026-12-11T120000Z.md");
  writeFileSync(path, "# locked\n");
  chmodSync(path, 0o000);
  try {
    const answer = await call({ path: "/reports/shop/2026-12-11T120000Z.md" });
    assert.equal(answer.status, 500);
    assert.match(answer.body, /be read \(no permission/);
  } finally {
    chmodSync(path, 0o600);
  }
});

// PRV-R9 (PRV-S4): a report written before the rename, headed "# Meeting:", is still served as is (one release).
test("PRV-R9: a report headed # Meeting: (written before the rename) is served as is", { timeout: 15000 }, async () => {
  mkdirSync(join(reports, "blog"), { recursive: true });
  writeFileSync(join(reports, "blog", "2026-12-01T100000Z.md"), "# Meeting: blog, 2026-12-01T10:00:00Z\n");
  const report = await call({ path: "/reports/blog/2026-12-01T100000Z.md" });
  assert.equal(report.status, 200);
  assert.equal(report.body, "# Meeting: blog, 2026-12-01T10:00:00Z\n");
});
