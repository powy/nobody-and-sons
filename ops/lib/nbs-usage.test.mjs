// Pins what the user reads from nbs: the usage text, byte for byte, and the words of each refusal of a command line.
// A move of the commands' declarations (usage, options, checks) must leave all of it as it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { USAGE, parseCommandLine } from "./nbs-plan.mjs";

const EXPECTED_USAGE = [
  "Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]",
  "  factory init|update                      set up or update the factory on this machine (install-host, vm-firewall, base image)",
  "  project init|update <owner/repo|name>    set up or update a project (add-project, create-vm, authorize-vm, vm-log-key, provision-vm)",
  "  project remove <project>                 delete the VM and its disk files, only once the mailbox holds every branch of it (needs the split layout)",
  "  start <project>                          start the work: the VM (if memory allows), main updated, the director",
  "  stop <project>                           stop the work: the director (asked to wrap up first), its branches pushed to the host, logs pulled, VM shut down",
  "  director start|stop <project>            start the director in the running VM, or stop it cleanly (asked to wrap up first)",
  "  director stop <project> --at <time>      schedule that clean stop in the VM (a systemd calendar time); --cancel removes it",
  "  director approve-spec <project> <branch> approve the specs of a mailbox branch before its merge, at the version it holds now: the items stacked on it may start",
  "  director send <project> <folder>         a prepared roadmap folder (roadmap.md, goals.md, settings.json, cuts/, briefs/) into the director's, once the VM's check accepts it",
  "  director prove-builders <project> <n>    have the director run the full check n times at once (2 to 8): the proof that lets maxConcurrentTasks count up to n",
  "  ui [--port <n>]                          the interface on http://127.8.7.38:<n> (default 8738): every project's state",
  "  pr <project> <branch>...                 branches of the mailbox to GitHub, then their PRs, after one approval; main synced first (needs the split layout)",
  "  pr <project> --check [<branch>...] [--json]  what is known of these branches, or of every branch of the mailbox not in main (problems, checks, work in the VM, conflicts), and whether each is ready: sends nothing, asks nothing, needs no terminal (--json: one JSON document, the notes on standard error)",
  "  pr <project> --ready                     every ready branch of the mailbox, sent the same way, bases first: no problem, a full check passed at its tip (the suite too, when the project's settings name one), no work waiting in its VM, no conflict with main or the branches before it, a base that is main, ready too or in an open PR",
  "  pr <project> <branch>...|--ready --prepare  the plan of that send, its problems checked, written under its digest: sends nothing, asks nothing, needs no terminal",
  "  pr <project> --approve <digest>          that plan, a send's or a retitle's, applied as it was shown, once, if nothing moved since and it is at most 30 minutes old: asks nothing, needs no terminal",
  "  pr <project> --retitle <branch> [--prepare]  the title and description of its open PR shown beside those its report gives now, then replaced, after one approval: pushes no commit (--prepare: the plan of it, for --approve)",
  "  pr <project> --sync                      GitHub's main into the checkout, then into the mailbox, and the merged branches listed",
  "  correct <project> <task id> [--file <path>]  a review remark, or a blocked task's answer, for the director (the text from --file, standard input, or $VISUAL/$EDITOR)",
  "  review prepare [<project>] [--no-copy]   the review report of every project (or one): the work brought back first (the hourly pass), then the report (pushes nothing)",
  "  review prepare [<project>] --new         the same, for every project (or one), only when a checks record arrived (the hourly timer's run)",
  "  review push <project>                    the backup push and draft PRs on the backup repo for ready branches",
  "  meeting ...                              the old name of review: still works, says so",
  "  report times <project> [--since <date>] [--json]  the time each item took, its attempts summed, from the last hourly copy (reads only; --since: a day, YYYY-MM-DD, UTC)",
  "",
  "Each command runs the scripts in ops/ in order, printing each one; run it again after fixing a stop.",
  "Steps that need root run through sudo. --dry-run runs every step's own --dry-run, as you, and changes nothing.",
  'To type nbs: alias nbs="node <this checkout>/ops/nbs.mjs" in your shell\'s rc file.',
].join("\n");

const GETOPT = (name) => `Unknown option '${name}'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${name}"`;
const AT_ONLY = "--at and --cancel are only for nbs director stop";
const DIGEST = "0123456789abcdef".repeat(4);
const JSON_ONLY = "--json is only for nbs report times and nbs pr --check";
const PORT_RULE = "--port expects a number from 1 to 65535";

const REFUSALS = [
  [["bogus"], "unknown command: bogus"],
  [[], "a command is expected"],
  [["factory"], "nbs factory expects init or update"],
  [["factory", "build"], "nbs factory expects init or update"],
  [["factory", "init", "extra"], "unexpected argument: extra"],
  [["factory", "init", "--force"], GETOPT("--force")],
  [["project", "init"], "nbs project init expects a GitHub address (owner/repo) or a project name"],
  [["project", "remove"], "nbs project remove expects a GitHub address (owner/repo) or a project name"],
  [["start"], "nbs start expects a project name"],
  [["stop", "a", "b"], "unexpected argument: b"],
  [["director", "stop"], "nbs director stop expects a project name"],
  [["director", "stop", "shop", "--at", "bad;rm"], '--at expects a systemd calendar time (starting with a letter, a digit or *, then letters, digits, spaces and : - * , . / ~ + only, at most 64): "bad;rm"'],
  [["director", "stop", "shop", "--at", "Mon 10:00", "--cancel"], "--at and --cancel can't go together"],
  [["director", "start", "shop", "--at", "10:00"], AT_ONLY],
  [["director", "start", "shop", "--cancel"], AT_ONLY],
  [["factory", "init", "--at", "x"], AT_ONLY],
  [["ui", "--port", "0"], PORT_RULE],
  [["ui", "--port", "x"], PORT_RULE],
  [["ui", "extra"], "unexpected argument: extra"],
  [["ui", "--dry-run"], "nbs ui has no --dry-run: it changes nothing by itself"],
  [["ui", "--port", "99999", "--dry-run"], "nbs ui has no --dry-run: it changes nothing by itself"],
  [["start", "shop", "--port", "80"], "nbs start has no --port"],
  [["start", "shop", "--port", "1", "--at", "x"], "nbs start has no --port"],
  [["pr", "shop"], "nbs pr expects a branch (<type>/<slug>) after the project"],
  [["pr", "shop", "--port", "1"], "nbs pr expects a branch (<type>/<slug>) after the project"],
  [["pr", "shop", "--sync", "feat/x"], "nbs pr <project> --sync takes no branch (--sync brings main in)"],
  [["start", "shop", "--sync"], "--sync is only for nbs pr"],
  [["start", "shop", "--check"], "--check is only for nbs pr"],
  [["pr", "--check"], "nbs pr expects a project name"],
  [["pr", "shop", "--check", "--sync"], "--check and --sync can't go together"],
  [["pr", "shop", "feat/x", "--check", "--sync"], "--check and --sync can't go together"],
  [["pr", "shop", "--check", "--dry-run"], "nbs pr --check has no --dry-run: it changes nothing by itself"],
  [["start", "shop", "--json"], JSON_ONLY],
  [["pr", "shop", "--json"], JSON_ONLY],
  [["pr", "shop", "feat/x", "--json"], JSON_ONLY],
  [["pr", "shop", "--ready", "--json"], JSON_ONLY],
  [["pr", "shop", "--sync", "--json"], JSON_ONLY],
  [["pr", "shop", "--check", "--json", "--dry-run"], "nbs pr --check has no --dry-run: it changes nothing by itself"],
  [["start", "shop", "--ready"], "--ready is only for nbs pr"],
  [["pr", "--ready"], "nbs pr expects a project name"],
  [["pr", "shop", "--ready", "--sync"], "--ready and --sync can't go together"],
  [["pr", "shop", "--ready", "--check"], "--ready and --check can't go together"],
  [["pr", "shop", "--ready", "feat/x"], "nbs pr <project> --ready takes no branch (it sends the ready ones)"],
  [["pr", "shop", "feat/x", "fix/y", "--ready", "--dry-run"], "nbs pr <project> --ready takes no branch (it sends the ready ones)"],
  [["start", "shop", "--prepare"], "--prepare is only for nbs pr"],
  [["pr", "--prepare"], "nbs pr expects a project name"],
  [["pr", "shop", "--prepare"], "nbs pr <project> --prepare expects branches (<type>/<slug>), or --ready"],
  [["pr", "shop", "--prepare", "--dry-run"], "nbs pr <project> --prepare expects branches (<type>/<slug>), or --ready"],
  [["pr", "shop", "--check", "--prepare"], "--prepare and --check can't go together"],
  [["pr", "shop", "--sync", "--prepare"], "--prepare and --sync can't go together"],
  [["pr", "shop", "--ready", "--prepare", "feat/x"], "nbs pr <project> --ready takes no branch (it sends the ready ones)"],
  [["pr", "shop", "feat/x", "--prepare", "--json"], JSON_ONLY],
  [["start", "shop", "--approve", DIGEST], "--approve is only for nbs pr"],
  [["pr", "--approve", DIGEST], "nbs pr expects a project name"],
  ...["abc", DIGEST.toUpperCase(), `${DIGEST}0`, `../${DIGEST.slice(3)}`, `${DIGEST}\n`, ""].map((digest) => [["pr", "shop", "--approve", digest], "--approve expects the digest --prepare printed: 64 characters, 0 to 9 and a to f"]),
  [["pr", "shop", "--approve", DIGEST, "feat/x"], "nbs pr <project> --approve takes no branch (the plan names them)"],
  ...["check", "ready", "sync", "prepare"].map((form) => [["pr", "shop", "--approve", DIGEST, `--${form}`], `--approve and --${form} can't go together`]),
  [["pr", "shop", "--approve", DIGEST, "--json"], JSON_ONLY],
  [["start", "shop", "--retitle"], "--retitle is only for nbs pr"],
  [["pr", "--retitle"], "nbs pr expects a project name"],
  [["pr", "shop", "--retitle"], "nbs pr <project> --retitle expects one branch (<type>/<slug>)"],
  [["pr", "shop", "--retitle", "--prepare"], "nbs pr <project> --retitle expects one branch (<type>/<slug>)"],
  [["pr", "shop", "--retitle", "feat/x", "fix/y"], "nbs pr <project> --retitle expects one branch (<type>/<slug>)"],
  ...["check", "ready", "sync"].map((form) => [["pr", "shop", "--retitle", "feat/x", `--${form}`], `--retitle and --${form} can't go together`]),
  [["pr", "shop", "--approve", DIGEST, "--retitle"], "--approve and --retitle can't go together"],
  [["pr", "shop", "--retitle", "feat/x", "--json"], JSON_ONLY],
  [["correct", "shop"], "nbs correct expects a task id after the project"],
  [["correct", "shop", "Bad_Id"], 'not a task id (lowercase letters and digits, single dashes, at most 63): "Bad_Id"'],
  [["correct", "shop", "t1", "--file", "f", "extra"], "unexpected argument: extra"],
  [["correct", "shop", "-a"], `${GETOPT("-a")} (a task id never starts with a dash)`],
  [["start", "shop", "--file", "f"], "--file is only for nbs correct"],
  [["review", "prepare", "--new", "--no-copy"], "--no-copy goes without --new: the --new run never refreshes the copy"],
  [["review", "push", "--new"], "--new is only for nbs review prepare"],
  [["review", "push"], "nbs review push expects a project name"],
  [["review", "push", "shop", "--no-copy"], "--no-copy is only for nbs review prepare"],
  [["start", "shop", "--new"], "--new is only for nbs review prepare"],
  [["start", "shop", "--no-copy"], "--no-copy is only for nbs review prepare"],
  [["review", "bogus"], "nbs review expects prepare or push"],
  [["project"], "nbs project expects init or update or remove"],
  [["director"], "nbs director expects start or stop or approve-spec or send or prove-builders"],
  [["director", "send"], "nbs director send expects a project name"],
  [["director", "send", "shop"], "nbs director send expects a folder after the project"],
  [["director", "send", "shop", ""], "nbs director send expects a folder after the project"],
  [["director", "send", "shop", "plan", "extra"], "unexpected argument: extra"],
  [["director", "send", "shop", "plan", "--at", "10:00"], AT_ONLY],
  [["director", "start", "shop", "plan"], "unexpected argument: plan"],
  [["stop"], "nbs stop expects a project name"],
  [["pr"], "nbs pr expects a project name"],
  [["correct"], "nbs correct expects a project name"],
  // A command line with two faults: the refusal that comes first.
  [["start", "--sync"], "--sync is only for nbs pr"],
  [["start", "shop", "--sync", "--file", "f"], "--sync is only for nbs pr"],
  [["start", "shop", "--file", "f", "--new"], "--file is only for nbs correct"],
  [["start", "shop", "--new", "--no-copy"], "--new is only for nbs review prepare"],
  [["correct", "shop", "Bad_Id", "extra"], 'not a task id (lowercase letters and digits, single dashes, at most 63): "Bad_Id"'],
  [["start", "a", "b", "--port", "1"], "unexpected argument: b"],
  [["start", "a", "b", "--at", "x"], "unexpected argument: b"],
  [["ui", "--dry-run", "--at", "x"], "nbs ui has no --dry-run: it changes nothing by itself"],
  [["ui", "--port", "0", "--at", "x"], AT_ONLY],
  [["director", "start", "shop", "--at", "bad;rm"], AT_ONLY],
  [["director", "stop", "shop", "--at", "bad;rm", "--cancel"], "--at and --cancel can't go together"],
];

test("CMD-R1: the usage text is the same, byte for byte", () => {
  assert.equal(USAGE, EXPECTED_USAGE);
});

test("CMD-R1: every refusal of a command line says the same words", () => {
  for (const [args, error] of REFUSALS) assert.deepEqual(parseCommandLine(args), { ok: false, error }, JSON.stringify(args));
});

test("CUT-R11: nbs director send takes a project and a folder, and has a dry run", () => {
  const parsed = parseCommandLine(["director", "send", "shop", "my plans/next", "--dry-run"]);
  assert.deepEqual([parsed.ok, parsed.command, parsed.action, parsed.target, parsed.folder, parsed.dryRun], [true, "director", "send", "shop", "my plans/next", true]);
  assert.equal("folder" in parseCommandLine(["director", "start", "shop"]), false);
});

test("SND-R2: nbs pr --check takes no branch, one or several, and goes with no form that sends", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", ...args]);
  assert.deepEqual([parsed("--check").ok, parsed("--check").check, parsed("--check").sync, parsed("--check").branches ?? []], [true, true, false, []]);
  assert.deepEqual([parsed("--check", "feat/a", "fix/b").check, parsed("--check", "feat/a", "fix/b").branches], [true, ["feat/a", "fix/b"]]);
  assert.equal(Boolean(parsed("feat/a").check), false);
  // The other forms of SND: refused with --check, before and after they exist.
  for (const other of [["--ready"], ["--prepare"], ["--approve", "a".repeat(64)]]) assert.equal(parsed("--check", ...other).ok, false, other[0]);
});

test("SND-R4: --json goes with nbs pr --check, with branches or none; without it the command line is unchanged", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", "--check", ...args]);
  assert.deepEqual([parsed("--json").ok, parsed("--json").check, parsed("--json").json], [true, true, true]);
  assert.deepEqual([parsed("feat/a", "--json").json, parsed("feat/a", "--json").branches], [true, ["feat/a"]]);
  assert.equal("json" in parsed(), false);
});

test("SND-R5: nbs pr --ready takes no branch, and has a dry run", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", ...args]);
  assert.deepEqual([parsed("--ready").ok, parsed("--ready").ready, parsed("--ready").sync, parsed("--ready").dryRun], [true, true, false, false]);
  assert.deepEqual([parsed("--ready", "--dry-run").ready, parsed("--ready", "--dry-run").dryRun], [true, true]);
  assert.equal(Boolean(parsed("feat/a").ready), false);
});

test("SND-R6: nbs pr --prepare goes with branches or --ready, and has a dry run", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", ...args]);
  assert.deepEqual([parsed("feat/a", "fix/b", "--prepare").prepare, parsed("feat/a", "fix/b", "--prepare").branches], [true, ["feat/a", "fix/b"]]);
  assert.deepEqual([parsed("--ready", "--prepare").prepare, parsed("--ready", "--prepare").ready], [true, true]);
  assert.deepEqual([parsed("feat/a", "--prepare", "--dry-run").ok, parsed("feat/a", "--prepare", "--dry-run").dryRun], [true, true]);
  assert.equal("prepare" in parsed("feat/a"), false);
});

test("SND-R7: nbs pr --approve takes a plan's digest and no branch, and has a dry run", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", ...args]);
  assert.deepEqual([parsed("--approve", DIGEST).ok, parsed("--approve", DIGEST).approve, parsed("--approve", DIGEST).dryRun], [true, DIGEST, false]);
  assert.deepEqual([parsed("--approve", DIGEST, "--dry-run").approve, parsed("--approve", DIGEST, "--dry-run").dryRun], [DIGEST, true]);
  assert.equal("approve" in parsed("feat/a"), false);
});

test("SND-R10: nbs pr --retitle takes one branch, with --prepare or --dry-run", () => {
  const parsed = (...args) => parseCommandLine(["pr", "shop", ...args]);
  assert.deepEqual([parsed("--retitle", "feat/a").retitle, parsed("--retitle", "feat/a").branch, parsed("feat/a", "--retitle").branch], [true, "feat/a", "feat/a"]);
  assert.deepEqual([parsed("--retitle", "feat/a", "--prepare", "--dry-run").prepare, parsed("--retitle", "feat/a", "--dry-run").dryRun], [true, true]);
  assert.equal("retitle" in parsed("feat/a"), false);
});

test("REV-S5: a refusal under the old name keeps it", () => {
  for (const [args, error] of [
    [["meeting", "push"], "nbs review push expects a project name"],
    [["meeting", "bogus"], "nbs review expects prepare or push"],
    [["meeting", "prepare", "--sync"], "--sync is only for nbs pr"],
  ])
    assert.deepEqual(parseCommandLine(args), { ok: false, error, oldName: "meeting" }, JSON.stringify(args));
});
