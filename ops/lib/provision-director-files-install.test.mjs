// VM-R18, VM-D26, from the review of the director files' step: an older VM moved to the loop service keeps it
// running (the factory's Node required, agent made to linger), and a failed install never mixes old and new files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MANAGED_SETTINGS, VM_LAYER } from "./base-image-content.mjs";
import { REQUIRED_TOOLS, planProvisionVm } from "./provision-vm-plan.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const NOTHING = sha("");
const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
const probe = {
  repo: true,
  origin: "nbs-host:/srv/nbs/shop.git",
  hostKey: "",
  miseConfig: false,
  miseMissing: false,
  logServe: NOTHING,
  logKeys: NOTHING,
  claudeManaged: sha(MANAGED_SETTINGS.trim()),
  directorGoals: true,
  directorRepo: true,
  claudeTrust: "yes",
  agentKit: "a".repeat(64),
  agentKitPlan: "nothing",
  directorSession: false,
  directorFiles: "e".repeat(64),
};
const facts = {
  projectName: "shop",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  domainRunning: true,
  address: "192.168.122.50",
  knownHostsFile: "/vm/k",
  knownHostsExists: true,
  poolError: null,
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  hostKey: "ssh-ed25519 AAAAC3NzaHostKey root@box",
  probe,
  probeError: null,
  agentKitDir: "/k",
  agentKitHash: "a".repeat(64),
  directorFilesDir: "/d",
  directorFilesHash: "d".repeat(64),
  directorFilesCommit: "1234567890abcdef1234567890abcdef12345678",
  publishedLogKeys: [],
};
const script = planProvisionVm(config, facts).actions.find((action) => action.type === "installDirectorFiles").script;
const firstInstall = script.indexOf("sudo -n install -D");
const firstRename = script.indexOf("sudo -n mv -f");
const unitTemplate = VM_LAYER.find((file) => file.target.endsWith(".service")).target;

test("VM-D26: the factory's Node is required before any file is installed (the loop service runs it)", () => {
  const node = script.indexOf("[ -x /opt/nbs/node/bin/node ] || {");
  assert.ok(node >= 0 && node < firstInstall, "checked first");
  assert.match(script.slice(node, firstInstall), /re-create this VM/);
});

test("VM-D26: agent is made to linger as the image does, before any file, so the loop survives the end of SSH even after a failed run", () => {
  const linger = script.indexOf("sudo -n touch /var/lib/systemd/linger/agent");
  assert.ok(linger > script.indexOf("[ -x /opt/nbs/node/bin/node ]"), "after the Node check");
  assert.ok(linger < firstInstall && linger < script.indexOf(`${unitTemplate}.nbs-new ${unitTemplate}`), "before the unit template is in place");
  assert.ok(script.includes("sudo -n install -d -m 755 /var/lib/systemd/linger"));
});

test("VM-R18: every file is installed under a temporary name first, then all are renamed; a failed install removes them", () => {
  for (const file of VM_LAYER) {
    assert.ok(script.includes(`"$d"/${file.source} ${file.target}.nbs-new || { sudo -n rm -f `), file.target);
    assert.ok(script.includes(`sudo -n mv -f ${file.target}.nbs-new ${file.target} || { sudo -n rm -f `), file.target);
  }
  assert.ok(script.lastIndexOf("sudo -n install -D") < firstRename, "every install before the first rename");
});

test("VM-R18: the director is checked again after the installs, just before the renames (a start in between)", () => {
  const line = script.split("\n").find((candidate) => candidate.includes("it started during the install"));
  const second = script.indexOf(line);
  assert.ok(second > script.lastIndexOf("sudo -n install -D") && second < firstRename);
  assert.match(line, /^if \{ .*systemctl --user show nbs-director@shop\.service.*\|\| tmux has-session -t "=director-shop"/);
  assert.match(line, /sudo -n rm -f .*\.nbs-new/, "nothing left behind");
  assert.match(line, /exit 3; fi$/);
});

test("VM-R18: the agent-owned folders above the director's are made as agent, never by sudo", () => {
  const made = script.split("\n").find((line) => line.startsWith("mkdir -p "));
  assert.equal(made, "mkdir -p /home/agent/.claude/skills || exit 1");
  assert.ok(script.indexOf(made) < firstInstall);
});
