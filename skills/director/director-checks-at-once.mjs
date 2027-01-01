#!/usr/bin/env node
// director-checks-at-once <JSON> (spec docs/specs/DIR-director.md, DIR-D24): runs the checks of a builders' proof at the
// same moment for the loop, which waits for them. The argument: { checks: [{ command, cwd, log, composeProject }],
// timeoutMs, stopFile, groupsFd? }: each shell command in its clean copy, its output appended to its log, its Compose
// project; the time limit of each; the stop request, which ends them all; the file descriptor that gets each check's
// process group at its start, one a line, so that the loop ends them if this process dies. Prints one line of JSON:
// { runs: [{ result: "pass"|"fail", exit, seconds, log }] in the order given, stopped, lowestFreeMemoryBytes, highestLoad }.
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, writeSync } from "node:fs";
import { freemem, loadavg } from "node:os";
import { endGroup, TIMER_MAX_MS } from "./lib/proc.mjs";

const SAMPLE_MS = 500;

const { checks, timeoutMs, stopFile, groupsFd } = JSON.parse(process.argv[2]);

/** Never throws: the check runs already, and this process still ends it. */
const tellGroup = (group) => {
  try {
    writeSync(groupsFd, `${group}\n`);
  } catch (error) {
    console.error(`the process group ${group} of a check couldn't be told to the loop: ${error.message}`);
  }
};

/** The check started in its own process group: { pid, ended }: its end, as { exit } (null: killed, or never started). */
const start = ({ command, cwd, log, composeProject }) => {
  const notStarted = (error) => {
    console.error(`a check couldn't start: ${error.message}`);
    return { exit: null };
  };
  try {
    const output = openSync(log, "a");
    const child = spawn("sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", output, output], env: { ...process.env, COMPOSE_PROJECT_NAME: composeProject } });
    closeSync(output);
    const ended = new Promise((resolve) => {
      child.on("exit", (exit) => resolve({ exit }));
      child.on("error", (error) => resolve(notStarted(error)));
    });
    if (child.pid !== undefined && groupsFd !== undefined) tellGroup(child.pid);
    return { pid: child.pid, ended };
  } catch (error) {
    // Its log can't be opened: the others, already started, go on to their end.
    return { pid: undefined, ended: Promise.resolve(notStarted(error)) };
  }
};

/** One check to its end, its time limit or `stop`'s: { result, exit, seconds, log }. */
const run = async (check, stop) => {
  const startedAt = Date.now();
  const { pid, ended } = start(check);
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(() => resolve("cut"), Math.min(timeoutMs, TIMER_MAX_MS))));
  const isCut = (await Promise.race([ended, late, stop])) === "cut";
  clearTimeout(timer);
  if (isCut && pid !== undefined) await endGroup(pid);
  const { exit } = await ended;
  return { result: exit === 0 && !isCut ? "pass" : "fail", exit, seconds: Math.round((Date.now() - startedAt) / 1000), log: check.log };
};

let stopped = false;
let lowestFreeMemoryBytes = freemem();
let highestLoad = loadavg()[0];
let sampler;
const stop = new Promise((resolve) => {
  const end = () => {
    stopped = true;
    resolve("cut");
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, end);
  sampler = setInterval(() => {
    lowestFreeMemoryBytes = Math.min(lowestFreeMemoryBytes, freemem());
    highestLoad = Math.max(highestLoad, loadavg()[0]);
    if (existsSync(stopFile)) end();
  }, SAMPLE_MS);
});
const runs = await Promise.all(checks.map((check) => run(check, stop)));
clearInterval(sampler);
console.log(JSON.stringify({ runs, stopped, lowestFreeMemoryBytes, highestLoad }));
