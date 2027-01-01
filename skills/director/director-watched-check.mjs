#!/usr/bin/env node
// director-watched-check <JSON> (spec docs/specs/CHK-full-checks.md, CHK-D8): runs one full check for the loop, which
// waits for it, and ends it when a branch it checks is merged meanwhile, or past its time limit. The argument:
// { command, timeoutMs, checkout, tips }: the shell command, run in the current folder; its time limit; the checkout to
// ask, and the branches' tips to look for in main. The command writes to this process's output. File descriptor 3 gets
// two lines of JSON: { group }, the check's process group, at its start; { status, signal, timedOut, merged } at its end.
import { spawn } from "node:child_process";
import { writeSync } from "node:fs";
import { plainCount } from "./lib/disk.mjs";
import { mergedNow } from "./lib/merged.mjs";
import { endGroup, TIMER_MAX_MS } from "./lib/proc.mjs";

// DIRECTOR_TEST_MERGED_POLL_MS: a test's shorter wait between two looks at main.
const MERGED_POLL_MS = plainCount(process.env.DIRECTOR_TEST_MERGED_POLL_MS) ?? 30_000;

const { command, timeoutMs, checkout, tips } = JSON.parse(process.argv[2]);
const say = (line) => writeSync(3, `${JSON.stringify(line)}\n`);

// Its own process group: ending the check ends what it started too.
const child = spawn("sh", ["-c", command], { stdio: ["ignore", "inherit", "inherit"], detached: true });
child.on("error", (error) => {
  console.error(`the full check couldn't start: ${error.message}`);
  process.exit(1);
});
if (child.pid !== undefined) say({ group: child.pid });

const exited = new Promise((resolve) => child.on("exit", (status, signal) => resolve({ status, signal })));
const timers = [];
const cut = new Promise((resolve) => {
  timers.push(setTimeout(() => resolve({ timedOut: true }), Math.min(timeoutMs, TIMER_MAX_MS)));
  timers.push(setInterval(() => mergedNow(checkout, tips) && resolve({ merged: true }), MERGED_POLL_MS));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => resolve({}));
});
const why = await Promise.race([exited.then(() => null), cut]);
timers.forEach(clearInterval);
if (why !== null) await endGroup(child.pid);
say({ ...(await exited), timedOut: false, merged: false, ...why });
