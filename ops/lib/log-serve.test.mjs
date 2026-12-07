import { test } from "node:test";
import assert from "node:assert/strict";
import { DAEMON_COMMAND, USAGE_COMMAND, LOG_MODULES, LOG_SERVE_CHECK_ANSWER, LOG_SERVE_CONFIG_PATH, LOG_SERVE_PATH, logKeyAuthorizedLines, logServeConfig, logServeScript } from "./log-serve.mjs";
import { pullSources } from "./pull-logs-plan.mjs";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOcurrentcurrentcurrentcurrentcurrentcurr";
const NEXT = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOnextnextnextnextnextnextnextnextnextnext";

test("HRLY-R9: the wrapper lives in a root folder of the VM, and its check answer is fixed", () => {
  assert.equal(LOG_SERVE_PATH, "/usr/local/libexec/nbs/log-serve");
  assert.equal(LOG_SERVE_CONFIG_PATH, "/usr/local/libexec/nbs/log-serve.conf");
  assert.equal(LOG_SERVE_CHECK_ANSWER, "nbs-log-serve ok");
});

test("HRLY-R9: the three folders served, one module each, relative to agent's home, archived where pull-vm-logs puts them", () => {
  assert.deepEqual(LOG_MODULES("shop").map(({ module, path }) => [module, path]), [
    ["agent-workflow-logs", ".agent-workflow/logs"],
    ["claude-projects", ".claude/projects"],
    ["director", "director/shop"],
  ]);
  assert.deepEqual(LOG_MODULES("shop").map(({ path, to }) => [`${path}/`, to]), pullSources("shop").map(({ from, to }) => [from, to]));
});

test("HRLY-R9: one authorized_keys line per published key: from the host's address only, restricted, forced to the wrapper with the project, marked by its comment", () => {
  assert.deepEqual(logKeyAuthorizedLines([`${KEY} nbs-log-copy:shop\n`, `${NEXT} nbs-log-copy:shop\n`], "shop", "192.168.122.1"), [
    `from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${KEY} nbs-log-copy:shop`,
    `from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${NEXT} nbs-log-copy:shop`,
  ]);
  assert.deepEqual(logKeyAuthorizedLines([], "shop", "192.168.122.1"), []);
});

test("HRLY-R9: a published text that isn't one ed25519 key gives no line (null)", () => {
  assert.equal(logKeyAuthorizedLines([`command="x" ${KEY}`], "shop", "192.168.122.1"), null);
  assert.equal(logKeyAuthorizedLines(["ssh-rsa AAAAB3 x"], "shop", "192.168.122.1"), null);
  assert.equal(logKeyAuthorizedLines([`${KEY} nbs-log-copy:shop\n${NEXT} nbs-log-copy:shop\n`], "shop", "192.168.122.1"), null, "two keys in one text: no newline reaches authorized_keys");
});

test("HRLY-R9: the marker comment is forced, whatever the published comment says", () => {
  assert.deepEqual(logKeyAuthorizedLines([`${KEY} someone@else`], "shop", "192.168.122.1"), [`from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${KEY} nbs-log-copy:shop`]);
});

test("HRLY-D7: the wrapper is a POSIX shell script that never globs and never names the Claude login or the push key", () => {
  const script = logServeScript("shop");
  assert.match(script, /^#!\/bin\/sh\n/);
  assert.match(script, /\nset -f\n/);
  assert.doesNotMatch(script, /credentials|nbs_push|\.ssh/);
  assert.match(script, /exec rsync --server --daemon --config=\/usr\/local\/libexec\/nbs\/log-serve\.conf \.\n/);
  assert.doesNotMatch(script, /--sender/);
  assert.ok(script.includes(`[ "$cmd" = '${DAEMON_COMMAND}' ] || deny`), "exactly the daemon command, nothing appended");
  assert.ok(script.includes(`echo '${LOG_SERVE_CHECK_ANSWER}'`), "the check answer is the constant the rotation waits for");
});

test("HRLY-D7: the daemon's settings: read-only, unlisted, links munged, link-following and deleting options refused, one module per folder", () => {
  const conf = logServeConfig("shop");
  for (const line of ["use chroot = no", "read only = yes", "list = no", "munge symlinks = yes"]) assert.match(conf, new RegExp(`^${line}$`, "m"));
  const refused = conf.match(/^refuse options = (.*)$/m)[1].split(" ");
  for (const option of ["delete*", "remove-source-files", "copy-links", "copy-dirlinks", "copy-unsafe-links", "keep-dirlinks", "copy-devices", "files-from"]) assert.ok(refused.includes(option), option);
  assert.match(conf, /^\[agent-workflow-logs\]\n {2}path = \/home\/agent\/\.agent-workflow\/logs$/m);
  assert.match(conf, /^\[claude-projects\]\n {2}path = \/home\/agent\/\.claude\/projects$/m);
  assert.match(conf, /^\[director\]\n {2}path = \/home\/agent\/director\/shop$/m);
  assert.doesNotMatch(conf, /credentials|nbs_push|\.ssh/);
});

test("HRLY-R7, HRLY-D11: `usage` runs the base image's pinned ccusage with the factory's Node, offline, as JSON, and nothing else", () => {
  assert.equal(USAGE_COMMAND, "/opt/nbs/node/bin/node /home/agent/.local/share/nbs/ccusage/node_modules/ccusage/src/cli.js daily --json --offline");
  const script = logServeScript("shop");
  assert.ok(script.includes(`if [ "$cmd" = usage ]; then cd "$HOME" || deny; exec ${USAGE_COMMAND}; fi`), script);
});
