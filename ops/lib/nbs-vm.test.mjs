import { test } from "node:test";
import assert from "node:assert/strict";
import { failureReason } from "./nbs-vm.mjs";

const MINUTE = 60 * 1000;
const failed = (code) => Object.assign(new Error(`spawnSync ssh ${code}`), { code });

test("CUT-R11: ssh ending before it read its whole input is said in ssh's words, not as a broken pipe", () => {
  const stderr = "Warning: x\nssh: connect to host 192.0.2.1 port 22: No route to host\n";
  assert.equal(failureReason({ error: failed("EPIPE"), status: 255, stderr }, MINUTE), "ssh: connect to host 192.0.2.1 port 22: No route to host");
  assert.equal(failureReason({ error: failed("EPIPE"), status: 255, stderr: "" }, MINUTE), "exit 255");
  assert.equal(failureReason({ error: failed("EPIPE"), status: null, stderr: "" }, MINUTE), "spawnSync ssh EPIPE");
});

test("CMD-R10: a command in the VM that failed says why: no answer, too much output, ssh missing, its last line, its status", () => {
  assert.equal(failureReason({ error: failed("ETIMEDOUT"), status: null, stderr: "" }, 10 * MINUTE), "no answer within 10 min");
  assert.equal(failureReason({ error: failed("ENOBUFS"), status: null, stderr: "" }, MINUTE), "stopped: more than 10 MiB of output");
  assert.equal(failureReason({ error: failed("ENOENT"), status: null, stderr: "" }, MINUTE), "spawnSync ssh ENOENT");
  assert.equal(failureReason({ status: 1, stderr: "one\ntwo\n" }, MINUTE), "two");
  assert.equal(failureReason({ status: 3, stderr: "" }, MINUTE), "exit 3");
});
