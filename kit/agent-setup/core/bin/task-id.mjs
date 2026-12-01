#!/usr/bin/env node
// task-id — prints a task identifier or a branch name.
//
// Task ID (report folder): <UTC date-time>_<ticket>_<slug>
//   node task-id.mjs "full refund" 12        →  2026-11-02-0442Z_12_full-refund
//   node task-id.mjs "fix rounding"          →  2026-11-02-0442Z_fix-rounding
//
// Branch name: <type>/<ticket>-<slug>
//   node task-id.mjs --branch feat "full refund" 12   →  feat/12-full-refund
//   node task-id.mjs --branch fix "session expiry"    →  fix/session-expiry
const TYPES = ["feat", "fix", "refactor", "perf", "test", "docs", "build", "ci", "chore", "revert"];

const args = process.argv.slice(2);
let branchType = null;
if (args[0] === "--branch") {
  branchType = args[1];
  args.splice(0, 2);
  if (!TYPES.includes(branchType)) {
    console.error(`branch type must be one of: ${TYPES.join(", ")}`);
    process.exit(1);
  }
}
const [summary, rawTicket] = args;
if (!summary) {
  console.error('usage: task-id [--branch <type>] "<short summary>" [ticket]');
  process.exit(1);
}

const slugify = (text, max) =>
  text
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    .slice(0, max).replace(/-$/, "");
const ticket = rawTicket ? slugify(rawTicket.replace(/^#/, ""), 20) : "";

if (branchType) {
  console.log(`${branchType}/${[ticket, slugify(summary, 40)].filter(Boolean).join("-")}`);
} else {
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const stamp =
    `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}` +
    `-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}Z`;
  console.log([stamp, rawTicket ? rawTicket.replace(/^#/, "") : "", slugify(summary, 40)].filter(Boolean).join("_"));
}
