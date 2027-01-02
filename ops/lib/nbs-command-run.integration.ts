// Integration: nbs itself, starting a command through its module's run, and the commands nbs.mjs still starts. A new
// command is added to a scratch copy of ops/, with nbs.mjs as it is; the others run from this repo. Changes nothing:
// dry runs and refusals, and one real run of the scratch command, with an empty PATH so that no sudo can start.
// nbs factory init's dry run reads the libvirt pool (one virsh query); its step scripts are replaced by empty files.
// Prerequisite: none; reads config/hosts/nbs-nobody-and-sons.json (the host copy's file, its project is `sample`).
// Run: node --test ops/lib/nbs-command-run.integration.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "nbs-nobody-and-sons";
const repoDir = fileURLToPath(new URL("../..", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nbs-command-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const emptyPath = join(scratch, "empty-path");
mkdirSync(emptyPath);

const nbsIn = (folder: string, ...args: string[]) => spawnSync(process.execPath, [join(folder, "ops", "nbs.mjs"), ...args, "--host", HOST, "--dry-run"], { encoding: "utf8" });
// Without --dry-run: with nothing on its PATH, it can start no program (sudo included).
const realRunIn = (folder: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(folder, "ops", "nbs.mjs"), ...args, "--host", HOST], { encoding: "utf8", env: { ...process.env, PATH: emptyPath } });

const copyOfRepo = (name: string): string => {
  const copy = join(scratch, name);
  for (const part of ["ops", "config", "package.json"]) cpSync(join(repoDir, part), join(copy, part), { recursive: true });
  return copy;
};

// A copy whose one difference is the command `greet`: its module and its line in the index.
const copyWithGreet = (name: string, runSource: string): string => {
  const copy = copyOfRepo(name);
  const commands = join(copy, "ops", "lib", "commands");
  writeFileSync(
    join(commands, "greet.ts"),
    `import type { CommandContext, CommandModule } from "./types.ts";\nexport const greet: CommandModule = { name: "greet", usage: ["  greet <project>"], spec: { target: "a project name" } };\n${runSource}`,
  );
  const index = readFileSync(join(commands, "index.ts"), "utf8");
  const edited = `import { greet } from "./greet.ts";\n${index.replace("COMMAND_MODULES: CommandModule[] = [", "COMMAND_MODULES: CommandModule[] = [greet, ")}`;
  assert.match(edited, /= \[greet, /);
  writeFileSync(join(commands, "index.ts"), edited);
  return copy;
};

test("a command whose module exports its run is started without a line in nbs.mjs, with one context, its result the exit status", () => {
  const copy = copyWithGreet(
    "with-run",
    `export const run = async ({ config, commandLine, say, complain, hostName, dryRun }: CommandContext): Promise<number> => {
  say(JSON.stringify({ projects: config.projects.map(({ name }) => name), command: commandLine.command, target: commandLine.target, hostName, dryRun }));
  complain("a complaint");
  return 7;
};\n`,
  );
  const result = nbsIn(copy, "greet", "shop");
  assert.equal(result.status, 7, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { projects: ["sample"], command: "greet", target: "shop", hostName: HOST, dryRun: true });
  assert.equal(result.stderr, "a complaint\n");
  const real = realRunIn(copy, "greet", "shop");
  assert.equal(real.status, 7, real.stderr);
  assert.equal(JSON.parse(real.stdout).dryRun, false);
});

test("a new command whose module has no run is refused, and never runs the steps of another command", () => {
  const result = nbsIn(copyWithGreet("without-run", ""), "greet", "shop");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /nbs greet has nothing to run/);
});

const assertUndeclared = (...args: string[]) => {
  const result = nbsIn(repoDir, ...args);
  const typed = args.join(" ");
  assert.equal(result.status, 1, typed);
  assert.equal(result.stdout, "", typed);
  assert.equal(result.stderr, `Cannot continue: "shop" is not a project declared in config/hosts/${HOST}.json (declared: sample)\n`, typed);
};

test("FLW-R7: nbs correct refuses a project that isn't declared, naming the declared ones", () => {
  assertUndeclared("correct", "shop", "login");
});

test("the commands nbs.mjs starts itself still reach their own refusal of an undeclared project", () => {
  assertUndeclared("start", "shop");
  assertUndeclared("stop", "shop");
  assertUndeclared("director", "start", "shop");
  assertUndeclared("director", "pause", "shop");
  assertUndeclared("director", "resume", "shop");
  assertUndeclared("director", "send", "shop", "plan");
  assertUndeclared("director", "prove-builders", "shop", "2");
  assertUndeclared("director", "suite", "shop", "feat/x");
  assertUndeclared("pr", "shop", "feat/x");
  assertUndeclared("pr", "shop", "--sync");
  assertUndeclared("review", "push", "shop");
  assertUndeclared("project", "remove", "shop");
});

test("CMD-R5: nbs factory init still runs its steps", () => {
  const copy = copyOfRepo("factory");
  for (const step of ["install-host", "vm-firewall", "build-base-image", "prune-timer", "review-timer", "sync-main-timer"]) writeFileSync(join(copy, "ops", `${step}.mjs`), "");
  const result = nbsIn(copy, "factory", "init");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^nbs factory init: host ${HOST}\n`));
  assert.match(result.stdout, /install-host\.mjs/);
});

test("CUT-R11: nbs director send refuses a folder that can't be sent before it looks at the VM", () => {
  const result = nbsIn(repoDir, "director", "send", "sample", join(scratch, "nowhere"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^nbs director send: .*nowhere.*: nothing sent\n$/);
});

test("FLW-R7: nbs correct's dry run with --file says what it would write", () => {
  const file = join(scratch, "remark.md");
  writeFileSync(file, "Rename the button.\n");
  const result = nbsIn(repoDir, "correct", "sample", "login", "--file", file);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^\(dry run\) would write corrections\/\d{8}T\d{6}Z-login\.md for login in nbs-sample \(19 bytes\)\n$/);
});
