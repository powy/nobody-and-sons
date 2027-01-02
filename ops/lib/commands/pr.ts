import type { CommandModule } from "./types.ts";

const DIGEST = /^[0-9a-f]{64}$/;

// PRM-R1: a branch of the mailbox to GitHub, then its PR.
export const pr: CommandModule = {
  name: "pr",
  usage: [
    "  pr <project> <branch>...                 branches of the mailbox to GitHub, then their PRs, after one approval; main synced first (needs the split layout)",
    "  pr <project> --check [<branch>...] [--json]  what is known of these branches, or of every branch of the mailbox not in main (problems, checks, work in the VM, conflicts), and whether each is ready: sends nothing, asks nothing, needs no terminal (--json: one JSON document, the notes on standard error)",
    "  pr <project> --ready                     every ready branch of the mailbox, sent the same way, bases first: no problem, a full check passed at its tip (the suite too, when the project's settings name one), no work waiting in its VM, no conflict with main or the branches before it, a base that is main, ready too or in an open PR",
    "  pr <project> <branch>...|--ready --prepare  the plan of that send, its problems checked, written under its digest: sends nothing, asks nothing, needs no terminal",
    "  pr <project> --approve <digest>          that plan, a send's or a retitle's, applied as it was shown, once, if nothing moved since and it is at most 30 minutes old: asks nothing, needs no terminal",
    "  pr <project> --retitle <branch> [--prepare]  the title and description of its open PR shown beside those its report gives now, then replaced, after one approval: pushes no commit (--prepare: the plan of it, for --approve)",
    "  pr <project> --sync                      GitHub's main into the checkout, then into the mailbox, and the merged branches listed",
  ],
  spec: { target: "a project name", branch: "a branch (<type>/<slug>)", branches: true, sync: true },
  // json: nbs report takes it too; report.ts refuses it for every other command line.
  options: { sync: { type: "boolean" }, check: { type: "boolean" }, ready: { type: "boolean" }, prepare: { type: "boolean" }, approve: { type: "string" }, retitle: { type: "boolean" }, json: { type: "boolean" } },
  checks: {
    options: [
      ({ syncing, command }) => (syncing && command !== "pr" ? "--sync is only for nbs pr" : null),
      ({ values, command }) => (values.check && command !== "pr" ? "--check is only for nbs pr" : null),
      ({ values, command }) => (values.ready && command !== "pr" ? "--ready is only for nbs pr" : null),
      ({ values, syncing }) => (values.ready && syncing ? "--ready and --sync can't go together" : null),
      ({ values }) => (values.ready && values.check ? "--ready and --check can't go together" : null),
      ({ values, syncing }) => (values.check && syncing ? "--check and --sync can't go together" : null),
      ({ values, command }) => (values.prepare && command !== "pr" ? "--prepare is only for nbs pr" : null),
      ({ values, syncing }) => (values.prepare && syncing ? "--prepare and --sync can't go together" : null),
      ({ values }) => (values.prepare && values.check ? "--prepare and --check can't go together" : null),
      ({ values, command }) => (values.approve !== undefined && command !== "pr" ? "--approve is only for nbs pr" : null),
      ({ values }) => {
        const other = values.approve === undefined ? undefined : ["check", "ready", "sync", "prepare", "retitle"].find((form) => values[form]);
        return other === undefined ? null : `--approve and --${other} can't go together`;
      },
      ({ values, command }) => (values.retitle && command !== "pr" ? "--retitle is only for nbs pr" : null),
      ({ values }) => {
        const other = values.retitle ? ["check", "ready", "sync"].find((form) => values[form]) : undefined;
        return other === undefined ? null : `--retitle and --${other} can't go together`;
      },
      // SND-R7: the digest becomes a file's name: nothing else ever reaches a path.
      ({ values }) => (values.approve !== undefined && !DIGEST.test(String(values.approve)) ? "--approve expects the digest --prepare printed: 64 characters, 0 to 9 and a to f" : null),
      ({ values }) => (values.check && values["dry-run"] ? "nbs pr --check has no --dry-run: it changes nothing by itself" : null),
    ],
    arguments: [
      ({ syncing, extra }) => (syncing && extra.length ? "nbs pr <project> --sync takes no branch (--sync brings main in)" : null),
      ({ values, branch }) => (values.ready && branch ? "nbs pr <project> --ready takes no branch (it sends the ready ones)" : null),
      // SND-R10: one branch: each pull request's texts are approved by themselves.
      ({ values, branch, extra }) => (values.retitle && (!branch || extra.length) ? "nbs pr <project> --retitle expects one branch (<type>/<slug>)" : null),
      ({ values, branch }) => (values.prepare && !values.ready && !branch ? "nbs pr <project> --prepare expects branches (<type>/<slug>), or --ready" : null),
      ({ values, branch }) => (values.approve !== undefined && branch ? "nbs pr <project> --approve takes no branch (the plan names them)" : null),
      // PRM-D15: nbs pr takes one branch or a batch of them; SND-R2: --check takes none too (the whole mailbox).
      ({ syncing, command, branch, named, values }) => (command === "pr" && !syncing && !values.check && !values.ready && values.approve === undefined && !branch ? `nbs ${named} expects a branch (<type>/<slug>) after the project` : null),
    ],
  },
};
