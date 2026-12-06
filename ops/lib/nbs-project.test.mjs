import { test } from "node:test";
import assert from "node:assert/strict";
import { declaredProject, configSnippet, parseCommandLine, parseGithubAddress, projectFor, projectSteps } from "./nbs-plan.mjs";
import { stepInvocation } from "./nbs-steps.mjs";

const shop = { name: "shop", owner: "Someone", repo: "Shop-App", vm: {}, testHost: false };
const config = { hostName: "box", projects: [shop] };

test("CMD-R1: parses nbs project init|update with one address or name", () => {
  const parsed = parseCommandLine(["project", "init", "someone/shop-app", "--dry-run"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "project");
  assert.equal(parsed.action, "init");
  assert.equal(parsed.target, "someone/shop-app");
  assert.equal(parsed.dryRun, true);
  assert.equal(parseCommandLine(["project", "update", "shop"]).target, "shop");
});

test("CMD-R1: nbs project needs exactly one address or name", () => {
  assert.equal(parseCommandLine(["project", "init"]).ok, false);
  assert.equal(parseCommandLine(["project", "init", "a/b", "c/d"]).ok, false);
  assert.equal(parseCommandLine(["project", "delete", "a/b"]).ok, false);
});

test("CMD-R6: reads the GitHub address forms", () => {
  const expected = { owner: "someone", repo: "shop-app" };
  for (const address of [
    "someone/shop-app",
    "someone/shop-app.git",
    "https://github.com/someone/shop-app",
    "https://github.com/someone/shop-app.git",
    "https://github.com/someone/shop-app/",
    "git@github.com:someone/shop-app.git",
    "git@github.com:someone/shop-app",
  ]) {
    assert.deepEqual(parseGithubAddress(address), expected, address);
  }
});

test("CMD-R6: refuses what is not a GitHub repo address", () => {
  for (const text of ["shop", "https://gitlab.com/someone/shop", "someone/shop/extra", "https://github.com/someone", "-x/shop", "some one/shop", ""]) {
    assert.equal(parseGithubAddress(text), null, text);
  }
});

test("CMD-R6: finds the declared project by its address, whatever the case", () => {
  assert.equal(projectFor(config, "someone/shop-app").project, shop);
  assert.equal(projectFor(config, "https://github.com/SOMEONE/shop-app.git").project, shop);
});

test("CMD-R6: finds the declared project by its name", () => {
  assert.equal(projectFor(config, "shop").project, shop);
});

test("CMD-R6: an undeclared address stops with the exact JSON to add to the host file", () => {
  const found = projectFor(config, "https://github.com/other/Blog");
  assert.equal(found.ok, false);
  assert.match(found.stop, /config\/hosts\/box\.json/);
  assert.deepEqual(JSON.parse(found.snippet), { projects: { blog: { github: "other/Blog" } } });
});

test("CMD-R6: a repo name the config would refuse stops with the rule", () => {
  const found = projectFor(config, "other/my_repo.js");
  assert.equal(found.ok, false);
  assert.equal(found.snippet, null);
  assert.match(found.stop, /lowercase letters, digits and dashes/);
});

test("CMD-R6: an undeclared name stops and lists the declared projects", () => {
  const found = projectFor(config, "blog");
  assert.equal(found.ok, false);
  assert.match(found.stop, /shop/);
  assert.equal(found.snippet, null);
});

test("CMD-R6: the snippet is valid JSON with the project under projects", () => {
  assert.deepEqual(JSON.parse(configSnippet("blog", { owner: "other", repo: "blog" })), { projects: { blog: { github: "other/blog" } } });
});

test("CMD-R6, HRLY-R10: project init and update run add-project, create-vm, authorize-vm, vm-log-key, provision-vm with the project's name", () => {
  for (const action of ["init", "update"]) {
    const steps = projectSteps(shop, action);
    assert.deepEqual(steps.map((step) => step.step), ["add-project", "create-vm", "authorize-vm", "vm-log-key", "provision-vm"]);
    assert.ok(steps.every((step) => step.args.length === 1 && step.args[0] === "shop"));
  }
});

test("CMD-R6, CMD-R3, HRLY-R10: add-project, authorize-vm and vm-log-key run through sudo, create-vm and provision-vm as the user, all with the project and --host", () => {
  const context = { repoDir: "/r", userNode: "node", factoryNode: null, host: "box", dryRun: false };
  const lines = projectSteps(shop, "init").map((step) => stepInvocation(step, context)).map(({ command, args }) => [command, ...args].join(" "));
  assert.deepEqual(lines, [
    "sudo node /r/ops/add-project.mjs shop --host box",
    "node /r/ops/create-vm.mjs shop --host box",
    "sudo node /r/ops/authorize-vm.mjs shop --host box",
    "sudo node /r/ops/vm-log-key.mjs shop --host box",
    "node /r/ops/provision-vm.mjs shop --host box",
  ]);
});

test("CMD-R6: an undeclared address whose name is already another project's stops without JSON, naming that project", () => {
  const found = projectFor(config, "other/shop");
  assert.equal(found.ok, false);
  assert.equal(found.snippet, null);
  assert.match(found.stop, /Someone\/Shop-App/);
});

test("CMD-R7, CMD-R6: a declared project is found by name; otherwise the stop lists the declared ones", () => {
  assert.equal(declaredProject(config, "shop").project, shop);
  const missing = declaredProject(config, "blog");
  assert.equal(missing.ok, false);
  assert.match(missing.stop, /config\/hosts\/box\.json/);
  assert.match(missing.stop, /shop/);
});
