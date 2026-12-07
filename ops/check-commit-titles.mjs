#!/usr/bin/env node
// Checks the titles of the commits a PR adds (CONTRIBUTING.md, "Commits"; ADR-0017). Read only.
// Usage: node ops/check-commit-titles.mjs <base> <head>
// Merge commits are skipped: a mechanical merge keeps git's default message.
import { execFileSync } from "node:child_process";
import { titleProblems } from "./lib/commit-title.mjs";

const [base, head] = process.argv.slice(2);
if (!base || !head) {
  process.stderr.write("usage: node ops/check-commit-titles.mjs <base> <head>\n");
  process.exit(2);
}

const commits = execFileSync("git", ["log", "--no-merges", "--format=%H%x09%s", `${base}..${head}`], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [sha, ...rest] = line.split("\t");
    return { sha, title: rest.join("\t") };
  });

const problems = titleProblems(commits);
problems.forEach((problem) => process.stderr.write(`${problem}\n`));
process.stdout.write(`${commits.length} commit(s) checked, ${problems.length} problem(s)\n`);
process.exitCode = problems.length ? 1 : 0;
