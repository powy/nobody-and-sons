// Integration: a command's run found by the command's name among the modules of a folder (real files, really imported).
// Prerequisite: none; it writes only in a scratch folder. Run: node --test ops/lib/command-run.integration.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findCommandRun } from "./command-run.ts";
import type { CommandContext } from "./commands/types.ts";

const scratch = mkdtempSync(join(tmpdir(), "nbs-command-run-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const folder = join(scratch, "commands");
mkdirSync(folder);
const imported = join(scratch, "imported");
// A module that must never be imported leaves a trace when it is.
const TRACED = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(imported)}, "");\nexport const run = () => 0;\n`;
writeFileSync(join(folder, "greet.ts"), "export const run = ({ commandLine }: { commandLine: { target?: string } }): number => (commandLine.target === \"shop\" ? 7 : 1);\n");
writeFileSync(join(folder, "fly-now.ts"), "export const run = async () => 3;\n");
writeFileSync(join(folder, "old.ts"), "export const old = { name: \"old\" };\n");
writeFileSync(join(folder, "broken.ts"), "throw new Error(\"broken on purpose\");\nexport const run = () => 0;\n");
writeFileSync(join(folder, "Loud.ts"), TRACED);
writeFileSync(join(folder, "script.mjs"), TRACED);
writeFileSync(join(scratch, "outside.ts"), TRACED);

const context = (target: string): CommandContext => ({
  config: { hostName: "h", projects: [] },
  commandLine: { command: "greet", target },
  say: () => {},
  complain: () => {},
  hostName: "h",
  dryRun: true,
});

test("a command module with a run is found by its name, and the run takes the context", async () => {
  const run = await findCommandRun("greet", folder);
  assert.equal(await run?.(context("shop")), 7);
  assert.equal(await run?.(context("other")), 1);
});

test("a command's name may hold a dash", async () => {
  const run = await findCommandRun("fly-now", folder);
  assert.equal(await run?.(context("shop")), 3);
});

test("a module without a run, or no module of that name, gives null", async () => {
  assert.equal(await findCommandRun("old", folder), null);
  assert.equal(await findCommandRun("absent", folder), null);
});

test("a module that can't be imported throws its own error, never taken for one without a run", async () => {
  await assert.rejects(findCommandRun("broken", folder), /broken on purpose/);
});

test("a name that isn't a command's, or a file that isn't a .ts module of the folder, is never imported", async () => {
  for (const name of ["../outside", "Loud", "script", "script.mjs", "./greet", "-greet", "greet.ts", ""]) assert.equal(await findCommandRun(name, folder), null, name);
  assert.equal(existsSync(imported), false);
});

test("by default the folder is ops/lib/commands/: nbs correct has its run there", async () => {
  assert.equal(typeof (await findCommandRun("correct")), "function");
});

test("by default the folder is ops/lib/commands/: what is there but is no command has no run", async () => {
  for (const name of ["index", "types"]) assert.equal(await findCommandRun(name), null, name);
});
