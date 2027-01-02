import { test } from "node:test";
import assert from "node:assert/strict";
import { readSendPlan } from "./pr-approve-plan.ts";
import { changesNothing, retitleDifferences, retitleLines, shownDifferences } from "./pr-retitle-plan.ts";
import { planDigest } from "./pr-send-plan.ts";
import type { GitHubPullRequest, PlanEntry, RetitledBranch, RetitlePlan } from "./pr-send-plan.ts";

// SND-R10: the title and description of an open pull request beside those its branch's report gives now.

const [MAIN, TIP, HEAD, OTHER] = ["a", "b", "c", "d"].map((digit) => digit.repeat(40)) as [string, string, string, string];
const AT = "2026-12-24T10:00:00.000Z";
const PLANNED: RetitledBranch = {
  branch: "feat/a",
  tip: TIP,
  base: "main",
  title: "fix(send): keep the commit",
  description: "Why it is kept.\n",
  pullRequest: { number: 5, url: "https://example.invalid/5", head: HEAD },
  basePullRequest: null,
  checks: { state: "none", at: null },
  vmWork: [],
  conflicts: [],
  replaces: { title: "feat(send): list", description: "Why it lists.\n" },
};
const planned = (change: Partial<RetitledBranch>): RetitledBranch => ({ ...PLANNED, ...change });
const shown = (branch: RetitledBranch, place: Parameters<typeof retitleLines>[2] = "same"): string[] => retitleLines("shop", branch, place);

test("SND-R10: the old and the new title and description are shown, each under its own name", () => {
  const text = shown(PLANNED).join("\n");
  assert.match(text, /#5.*feat\/a → main/);
  assert.match(text, /title on GitHub: feat\(send\): list\n.*title from the branch: fix\(send\): keep the commit\n/);
  assert.match(text, /description on GitHub:\n {5}Why it lists\.\n.*description from the branch:\n {5}Why it is kept\./);
  assert.match(text, /title: type fix, branch type feat/, "SND-R8");
  assert.ok(shown(PLANNED).every((line) => !line.endsWith("?")), "the question is the terminal's");
});

test("SND-R10: a text that doesn't change is said once, and an empty one is said empty", () => {
  const sameTitle = shown(planned({ title: PLANNED.replaces.title })).join("\n");
  assert.match(sameTitle, /title, unchanged: feat\(send\): list/);
  assert.doesNotMatch(sameTitle, /title on GitHub/);
  const sameDescription = shown(planned({ description: PLANNED.replaces.description })).join("\n");
  assert.match(sameDescription, /description, unchanged/);
  assert.doesNotMatch(sameDescription, /description on GitHub/);
  assert.match(shown(planned({ replaces: { title: "x", description: "" } })).join("\n"), /description on GitHub: none/);
});

test("SND-R10, PRM-D20: a description is cut to 12 lines; a difference past what is shown is said, never hidden", () => {
  const long = (last: string): string => [...Array.from({ length: 14 }, (_, index) => `line ${index + 1}`), last].join("\n");
  const late = shown(planned({ description: long("new end"), replaces: { title: "x", description: long("old end") } })).join("\n");
  assert.match(late, /… 3 more lines/);
  assert.match(late, /they differ only past what is shown, first on line 15/);
  const wide = shown(planned({ description: `${"x".repeat(300)}new`, replaces: { title: "x", description: `${"x".repeat(300)}old` } })).join("\n");
  assert.match(wide, /they differ only past what is shown, first on line 1\b/);
  assert.doesNotMatch(shown(PLANNED).join("\n"), /past what is shown/);
  // Text added by hand on GitHub below the part shown is about to be lost: said even when the first lines differ too.
  const both = shown(planned({ description: `New.\n${long("end")}`, replaces: { title: "x", description: `Old.\n${long("added by hand")}` } })).join("\n");
  assert.match(both, /they also differ past what is shown, first on line 16\b.*--prepare/);
  const short = shown(planned({ description: `New.\n${long("end")}`, replaces: { title: "x", description: `Old.\n${long("end")}` } })).join("\n");
  assert.doesNotMatch(short, /past what is shown/);
});

test("SND-R10: a pull request whose head isn't the mailbox's tip is said; one at the tip isn't", () => {
  assert.match(shown(PLANNED, "behind").join("\n"), /#5 is behind the mailbox's tip: .*commits GitHub doesn't have yet/);
  assert.match(shown(PLANNED, "ahead").join("\n"), /commits the mailbox's branch lacks/);
  assert.doesNotMatch(shown(PLANNED, "same").join("\n"), /mailbox's/);
});

test("SND-R10: no title makes a line of its own", () => {
  const lines = shown(planned({ replaces: { title: "x\n  title from the branch: y", description: "" } }));
  assert.ok(lines.length > 0 && lines.every((line) => !line.includes("\n")));
});

test("SND-R10: nothing changes when both texts are the same, line endings and the last blank lines aside", () => {
  const same = { title: PLANNED.title, description: PLANNED.description };
  assert.equal(changesNothing(PLANNED), false);
  assert.equal(changesNothing(planned({ replaces: same })), true);
  assert.equal(changesNothing(planned({ description: "One.\n\nTwo.\n", replaces: { ...same, description: "One.\r\n\r\nTwo." } })), true);
  assert.equal(changesNothing(planned({ replaces: { ...same, title: "other" } })), false);
  assert.equal(changesNothing(planned({ replaces: { ...same, description: " Why it is kept.\n" } })), false);
});

const ON_GITHUB: GitHubPullRequest = { number: 5, url: null, head: HEAD, base: "main", ...PLANNED.replaces };

test("SND-R10: what GitHub no longer holds as shown: its title, its description, its head, or the pull request itself", () => {
  const only = (now: GitHubPullRequest | null, words: RegExp): void => {
    const differences = shownDifferences(PLANNED, now);
    assert.equal(differences.length, 1, differences.join("\n"));
    assert.match(differences[0] ?? "", words);
  };
  assert.deepEqual(shownDifferences(PLANNED, ON_GITHUB), []);
  only({ ...ON_GITHUB, title: "by hand\nfeat/x" }, /^feat\/a's title on GitHub is now: by hand\\nfeat\/x$/);
  only({ ...ON_GITHUB, description: "Why it lists." }, /^feat\/a's description on GitHub changed$/);
  only({ ...ON_GITHUB, head: OTHER }, /^feat\/a's pull request #5 moved \(ccccccc then, ddddddd now\)$/);
  only({ ...ON_GITHUB, base: "feat/b" }, /^feat\/a's pull request #5 goes against another base \(main then, feat\/b now\)$/);
  only({ ...ON_GITHUB, number: 6 }, /#5 then, #6 now/);
  only(null, /#5 is no longer open/);
  assert.equal(shownDifferences(PLANNED, { ...ON_GITHUB, title: "x", description: "y" }).length, 2);
});

const PLAN: RetitlePlan = { version: 1, kind: "retitle", project: "shop", at: AT, main: MAIN, branches: [PLANNED] };
const ENTRY: PlanEntry = { name: "feat/a", base: "main", title: PLANNED.title, body: PLANNED.description, commit: TIP };

test("SND-R10, SND-R7: a retitle's plan is compared with main, the tip, the base, the report's texts and GitHub's", () => {
  const present = { main: MAIN, entry: ENTRY, github: ON_GITHUB };
  assert.deepEqual(retitleDifferences(PLAN, present), []);
  const changed: Array<[RegExp, Partial<typeof present>]> = [
    [/main moved since the plan/, { main: OTHER }],
    [/^feat\/a moved since the plan \(bbbbbbb then, ddddddd now\)/, { entry: { ...ENTRY, commit: OTHER } }],
    // Read from the same pull request, so said once.
    [/base changed since the plan \(main then, feat\/b now\)/, { entry: { ...ENTRY, base: "feat/b" }, github: { ...ON_GITHUB, base: "feat/b" } }],
    [/^feat\/a's title is now: feat\(send\): other/, { entry: { ...ENTRY, title: "feat(send): other" } }],
    [/^feat\/a's description changed since the plan/, { entry: { ...ENTRY, body: "other" } }],
    [/title on GitHub/, { github: { ...ON_GITHUB, title: "by hand" } }],
  ];
  for (const [words, change] of changed) {
    const differences = retitleDifferences(PLAN, { ...present, ...change });
    assert.equal(differences.length, 1, differences.join("\n"));
    assert.match(differences[0] ?? "", words);
  }
  assert.equal(retitleDifferences(PLAN, { main: OTHER, entry: { ...ENTRY, commit: OTHER }, github: { ...ON_GITHUB, description: "x" } }).length, 3);
});

test("SND-R10, SND-D10: a retitle's plan is read back as it was made; one that isn't whole is refused", () => {
  const reading = (value: object): ReturnType<typeof readSendPlan> =>
    readSendPlan(JSON.stringify(value), { digest: planDigest(value as RetitlePlan), project: "shop", now: Date.parse(AT) + 60_000 });
  assert.deepEqual(reading(PLAN), { plan: PLAN });
  // A description written on GitHub may be longer than one nbs sends.
  const long = { ...PLAN, branches: [planned({ replaces: { title: "x", description: "x".repeat(65_500) } })] };
  assert.deepEqual(reading(long), { plan: long });
  const { replaces, ...sendBranch } = PLANNED;
  const refused: Array<[string, object]> = [
    ["a kind this nbs doesn't know", { ...PLAN, kind: "merge" }],
    ["nothing replaced", { ...PLAN, branches: [sendBranch] }],
    ["a replaced title that is no text", { ...PLAN, branches: [{ ...PLANNED, replaces: { ...replaces, title: 3 } }] }],
    ["no pull request", { ...PLAN, branches: [{ ...PLANNED, pullRequest: null }] }],
    ["two branches", { ...PLAN, branches: [PLANNED, { ...PLANNED, branch: "feat/b" }] }],
  ];
  for (const [what, value] of refused) assert.ok("error" in reading(value), what);
  const old = readSendPlan(JSON.stringify(PLAN), { digest: planDigest(PLAN), project: "shop", now: Date.parse(AT) + 31 * 60_000 });
  assert.match("error" in old ? old.error : "", /nothing was edited; prepare it again: nbs pr shop --retitle feat\/a --prepare/);
});
