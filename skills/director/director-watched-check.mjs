#!/usr/bin/env node
// director-watched-check <JSON> (spec docs/specs/CHK-full-checks.md, CHK-D8): runs one full check for the loop, which
// waits for it, and ends it when a branch it checks is merged meanwhile, or past its time limit. The argument:
// { command, timeoutMs, checkout, tips }: the shell command, run in the current folder; its time limit; the checkout to
// ask, and the branches' tips to look for in main. The command writes to this process's output; how it ended goes to file
// descriptor 3, as JSON: { status, signal, timedOut, merged }.
import { spawn } from "node:child_process";
import { writeSync } from "node:fs";
import { plainCount } from "./lib/disk.mjs";
import { mergedNow } from "./lib/merged.mjs";

const KILL_GRACE_MS = 10_000;
// The longest a timer can wait (24 days): past it, Node fires at once.
const TIMER_MAX_MS = 2 ** 31 - 1;
// DIRECTOR_TEST_MERGED_POLL_MS: a test's shorter wait between two looks at main.
const MERGED_POLL_MS = plainCount(process.env.DIRECTOR_TEST_MERGED_POLL_MS) ?? 30_000;

const { command, timeoutMs, checkout, tips } = JSON.parse(process.argv[2]);
// Its own process group: ending the check ends what it started too.
const child = spawn("sh", ["-c", command], { stdio: ["ignore", "inherit", "inherit"], detached: true });

const signalGroup = (signal) => {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is gone.
  }
};
const ended = { timedOut: false, merged: false };
const end = (why) => {
  if (why !== undefined) ended[why] = true;
  signalGroup("SIGTERM");
  setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS).unref();
};

const limit = setTimeout(() => end("timedOut"), Math.min(timeoutMs, TIMER_MAX_MS));
const poll = setInterval(() => {
  if (!mergedNow(checkout, tips)) return;
  clearInterval(poll);
  end("merged");
}, MERGED_POLL_MS);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => end());

child.on("error", (error) => {
  console.error(`the full check couldn't start: ${error.message}`);
  process.exit(1);
});
child.on("exit", (status, signal) => {
  clearTimeout(limit);
  clearInterval(poll);
  // What outlives an ended check would go on in a folder about to be removed.
  if (ended.timedOut || ended.merged) signalGroup("SIGKILL");
  writeSync(3, JSON.stringify({ status, signal, ...ended }));
  process.exit(0);
});
