import { test } from "node:test";
import assert from "node:assert/strict";
import { LOG_SERVE_CHECK_ANSWER, LOG_SERVE_PATH, LOG_SOURCES, logKeyAuthorizedLines, logServeScript } from "./log-serve.mjs";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOcurrentcurrentcurrentcurrentcurrentcurr";
const NEXT = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOnextnextnextnextnextnextnextnextnextnext";

test("HRLY-R9: the wrapper lives in a root folder of the VM, and its check answer is fixed", () => {
  assert.equal(LOG_SERVE_PATH, "/usr/local/libexec/nbs/log-serve");
  assert.equal(LOG_SERVE_CHECK_ANSWER, "nbs-log-serve ok");
});

test("HRLY-R9: the three folders served, relative to agent's home", () => {
  assert.deepEqual(LOG_SOURCES("shop"), [".agent-workflow/logs/", ".claude/projects/", "director/shop/"]);
});

test("HRLY-R9: one authorized_keys line per published key: restricted, forced to the wrapper with the project, marked by its comment", () => {
  assert.deepEqual(logKeyAuthorizedLines([`${KEY} nbs-log-copy:shop\n`, `${NEXT} nbs-log-copy:shop\n`], "shop"), [
    `restrict,command="/usr/local/libexec/nbs/log-serve shop" ${KEY} nbs-log-copy:shop`,
    `restrict,command="/usr/local/libexec/nbs/log-serve shop" ${NEXT} nbs-log-copy:shop`,
  ]);
  assert.deepEqual(logKeyAuthorizedLines([], "shop"), []);
});

test("HRLY-R9: a published text that isn't one ed25519 key gives no line (null)", () => {
  assert.equal(logKeyAuthorizedLines([`command="x" ${KEY}`], "shop"), null);
  assert.equal(logKeyAuthorizedLines(["ssh-rsa AAAAB3 x"], "shop"), null);
  assert.equal(logKeyAuthorizedLines([`${KEY} nbs-log-copy:shop\n${NEXT} nbs-log-copy:shop\n`], "shop"), null, "two keys in one text: no newline reaches authorized_keys");
});

test("HRLY-R9: the marker comment is forced, whatever the published comment says", () => {
  assert.deepEqual(logKeyAuthorizedLines([`${KEY} someone@else`], "shop"), [`restrict,command="/usr/local/libexec/nbs/log-serve shop" ${KEY} nbs-log-copy:shop`]);
});

test("HRLY-D7: the wrapper is a POSIX shell script that never globs and never names the Claude login or the push key", () => {
  const script = logServeScript();
  assert.match(script, /^#!\/bin\/sh\n/);
  assert.match(script, /\nset -f\n/);
  assert.doesNotMatch(script, /credentials|nbs_push|\.ssh/);
  assert.match(script, /exec rsync --server --sender /);
});
