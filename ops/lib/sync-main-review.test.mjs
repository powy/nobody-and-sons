// From the review of FLW-S1: the user's own ssh command kept, the dry run naming the take that runs, a sudoers that
// needs a terminal said.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sudoersMainNotes } from "./bundle-wrappers.mjs";
import { syncDryRunLines, unattendedGitEnv } from "./pr-sync-plan.mjs";

test("FLW-R1: GIT_SSH set by the user is kept too: no GIT_SSH_COMMAND over it", () => {
  assert.equal(unattendedGitEnv({ GIT_SSH: "/usr/bin/my-ssh" }).GIT_SSH_COMMAND, undefined);
  assert.equal(unattendedGitEnv({ GIT_SSH: "/usr/bin/my-ssh" }).GIT_TERMINAL_PROMPT, "0");
});

test("FLW-R1: the unattended dry run names sudo -n, as the timer runs it; nbs pr's dry run is unchanged", () => {
  const config = { hostName: "box", root: "/home/me/work", layout: "split", projects: [{ name: "shop" }] };
  assert.match(syncDryRunLines(config, "shop", { unattended: true }).join("\n"), /sudo -n -u factory \/opt\/nbs\/bin\/nbs-take-main shop/);
  assert.doesNotMatch(syncDryRunLines(config, "shop").join("\n"), /sudo -n/);
});

test("FLW-R1: a sudoers default requiretty is said: the timer has no terminal", () => {
  const debian = "Defaults\tenv_reset\n@includedir /etc/sudoers.d\n";
  assert.match(sudoersMainNotes(`Defaults requiretty\n${debian}`).join("\n"), /requiretty/);
  assert.match(sudoersMainNotes(`Defaults env_reset, requiretty\n${debian}`).join("\n"), /requiretty/);
  assert.deepEqual(sudoersMainNotes(`Defaults !requiretty\n${debian}`), []);
});
