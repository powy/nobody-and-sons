#!/usr/bin/env node
// director-watched-check <JSON> (spec docs/specs/CHK-full-checks.md, CHK-D8, CHK-D10): runs one full check for the
// loop, which waits for it, or the big tests beside it, and ends it when a branch it checks is merged meanwhile, or past its time limit. The argument:
// { command, timeoutMs, checkout, tips, endsLeftovers? }: the shell command, run in the current folder; its time limit; the checkout to
// ask, and the branches' tips to look for in main; whether what the
// command leaves running when it ends by itself is ended too (the big tests: an emulator, a fixed port, CHK-D10). The command writes to this process's output. File descriptor 3 gets
// two lines of JSON: { group }, the check's process group, at its start; { status, signal, timedOut, merged, stopped } at its end
// (stopped: this process was told to end).
import { spawn } from "node:child_process";
import { writeSync } from "node:fs";
import { plainCount } from "./lib/disk.mjs";
import { mergedNow } from "./lib/merged.mjs";
import { endGroup, groupAlive, TIMER_MAX_MS } from "./lib/proc.mjs";

// DIRECTOR_TEST_MERGED_POLL_MS: a test's shorter wait between two looks at main.
const MERGED_POLL_MS = plainCount(process.env.DIRECTOR_TEST_MERGED_POLL_MS) ?? 30_000;

const { command, timeoutMs, checkout, tips, endsLeftovers = false } = JSON.parse(process.argv[2]);
/** Never throws: on a full disk (the big tests' answer is a file), this process still ends what it started. */
const say = (line) => {
  try {
    writeSync(3, `${JSON.stringify(line)}\n`);
  } catch (error) {
    console.error(`the check's watcher can't say ${JSON.stringify(line)}: ${error.message}`);
  }
};

// Its own process group: ending the check ends what it started too.
const child = spawn("sh", ["-c", command], { stdio: ["ignore", "inherit", "inherit"], detached: true });
child.on("error", (error) => {
  console.error(`the check couldn't start: ${error.message}`);
  process.exit(1);
});
if (child.pid !== undefined) say({ group: child.pid });

const exited = new Promise((resolve) => child.on("exit", (status, signal) => resolve({ status, signal })));
const timers = [];
const cut = new Promise((resolve) => {
  timers.push(setTimeout(() => resolve({ timedOut: true }), Math.min(timeoutMs, TIMER_MAX_MS)));
  timers.push(setInterval(() => mergedNow(checkout, tips) && resolve({ merged: true }), MERGED_POLL_MS));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => resolve({ stopped: true }));
});
const why = await Promise.race([exited.then(() => null), cut]);
timers.forEach(clearInterval);
if (why !== null || (endsLeftovers && child.pid !== undefined && groupAlive(child.pid))) await endGroup(child.pid);
say({ ...(await exited), timedOut: false, merged: false, stopped: false, ...why });
