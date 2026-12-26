// Integration test of nbs report times on a scratch workspace: the task files as the hourly copy leaves them, and the
// real nbs.mjs for its wiring. Prerequisites: none beyond Node. Changes nothing outside the scratch folder; reads this
// repo's config/hosts/nbs-nobody-and-sons.json.
// Run: node --test "ops/**/*.integration.ts"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./commands/report.ts";
import { workspacePaths } from "./layout.mjs";

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
let scratch: string;
let config: { hostName: string; root: string; layout: string; libvirtPool: string; projects: { name: string }[] };
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-report-times-"));
  config = { hostName: "box", root: join(scratch, "work"), layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }, { name: "empty" }] };
  const tasks = join(workspacePaths(config, "shop").state, "tasks");
  mkdirSync(tasks, { recursive: true });
  const task = (id: string, day: string) =>
    writeFileSync(join(tasks, `${id}.json`), JSON.stringify({ id, branch: `feat/${id}`, state: "done", attempts: [{ startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T08:30:00.000Z`, result: "done" }] }));
  task("cart", "2026-12-08");
  task("pay", "2026-12-09");
  writeFileSync(join(tasks, "cart.outcome.json"), '{"outcome":"done"}');
  writeFileSync(join(tasks, "torn.json"), '{"id":"torn",');
  writeFileSync(join(tasks, "bad\u001b[2J.json"), "{");
  writeFileSync(join(tasks, "x\nDelivered: 99 items.json"), "{");
  writeFileSync(join(tasks, "renamed.json"), JSON.stringify({ id: "cart", branch: "feat/cart", state: "running", attempts: [] }));
  symlinkSync("/etc/hostname", join(tasks, "link.json"));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const report = async (target: string, options: { since?: string; json?: boolean } = {}) => {
  const said: string[] = [];
  const complained: string[] = [];
  const commandLine = { command: "report", action: "times", target, since: options.since ?? null, json: options.json ?? false };
  const status = await run({ config, commandLine, say: (line) => said.push(line), complain: (line) => complained.push(line), hostName: "box", dryRun: false });
  return { status, text: said.join("\n"), complaint: complained.join("\n") };
};

test("nbs report times reads the task files of the state copy, and names those it can't read", async () => {
  const { status, text } = await report("shop");
  assert.equal(status, 0);
  assert.match(text, /0 h 30 .* cart$/m);
  assert.match(text, /0 h 30 .* pay$/m);
  assert.match(text, /Delivered: 2 items/);
  assert.match(text, /tasks\/torn\.json not read/);
  assert.match(text, /tasks\/link\.json not read: a link/);
  assert.match(text, /tasks\/renamed\.json not read: its id is not its file's name/);
  assert.doesNotMatch(text, /outcome/);
  assert.doesNotMatch(text, /\u001b/);
  assert.doesNotMatch(text, /^Delivered: 99/m);
});

test("nbs report times --json prints one JSON value, with --since applied", async () => {
  const { status, text } = await report("shop", { json: true, since: "2026-12-09" });
  assert.equal(status, 0);
  const value = JSON.parse(text);
  assert.deepEqual(value.items.map((item: { id: string }) => item.id), ["pay"]);
  assert.deepEqual(value.delivered, { count: 1, medianMs: 1_800_000, meanMs: 1_800_000, perDay: [{ day: "2026-12-09", count: 1 }] });
  assert.equal(value.notes.length, 5);
});

test("nbs report times writes nothing", async () => {
  const listing = () =>
    readdirSync(scratch, { recursive: true })
      .map(String)
      .sort()
      .map((name) => [name, lstatSync(join(scratch, name)).isFile() ? readFileSync(join(scratch, name), "utf8") : null]);
  const before = listing();
  await report("shop");
  await report("shop", { json: true });
  assert.deepEqual(listing(), before);
});

test("nbs report times says when the project has no state copy, and refuses an undeclared project", async () => {
  const uncopied = await report("empty");
  assert.equal(uncopied.status, 1);
  assert.match(uncopied.complaint, /no task files.*state\/tasks/);
  assert.equal(uncopied.text, "");
  const undeclared = await report("nowhere");
  assert.equal(undeclared.status, 1);
  assert.match(undeclared.complaint, /Cannot continue: "nowhere" is not a project declared/);
});

test("nbs.mjs starts the report without a terminal", () => {
  const result = spawnSync(process.execPath, [NBS, "report", "times", "nowhere", "--host", "nbs-nobody-and-sons"], { encoding: "utf8", input: "" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Cannot continue: "nowhere" is not a project declared/);
});
