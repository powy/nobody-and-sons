// VM-R18: provision-vm brings the director's files (IMG-R14's VM_LAYER) to an existing VM. VM-R19: it no longer copies
// the project kit into the checkout. CMD-R16: nbs start says when a VM's director files are not the factory's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MANAGED_SETTINGS, VM_LAYER } from "./base-image-content.mjs";
import { DIRECTOR_FILES_STAMP, directorFilesHash, directorFilesHashCommand } from "./director-files.mjs";
import { describeAction } from "./plan.mjs";
import { REQUIRED_TOOLS, VM_DIRECTOR_FILES_DIR, copyDirectorFilesArgs, parseProbe, planProvisionVm, probeScript } from "./provision-vm-plan.mjs";
import { parseVmProbe, planStartVm, vmProbeScript } from "./nbs-vm-plan.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const NOTHING = sha("");
const CURRENT = "d".repeat(64);
const COMMIT = "1234567890abcdef1234567890abcdef12345678";
const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
const readyVm = {
  repo: true,
  origin: "nbs-host:/srv/nbs/shop.git",
  hostKey: "ssh-ed25519 AAAAC3NzaHostKey",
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
  directorFiles: CURRENT,
};
const facts = {
  projectName: "shop",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  domainRunning: true,
  address: "192.168.122.50",
  knownHostsFile: "/vm/nbs-shop.known_hosts",
  knownHostsExists: true,
  poolError: null,
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  hostKey: "ssh-ed25519 AAAAC3NzaHostKey root@box",
  probe: readyVm,
  probeError: null,
  agentKitDir: "/factory/kit/agent-setup",
  agentKitHash: "a".repeat(64),
  directorFilesDir: "/tmp/nbs-director-files-x",
  directorFilesHash: CURRENT,
  directorFilesCommit: COMMIT,
  publishedLogKeys: [],
};
const types = (plan) => plan.actions.map((action) => action.type);
const stale = { ...facts, probe: { ...readyVm, directorFiles: "e".repeat(64) } };
const installOf = (plan) => plan.actions.find((action) => action.type === "installDirectorFiles");

test("VM-R18: the host's hash of the director's files is the VM's: sha256sum lines of each target, in the layer's order, hashed", () => {
  const files = [
    { target: "/home/agent/.claude/skills/director/SKILL.md", content: Buffer.from("a") },
    { target: "/usr/local/bin/nbs-director", content: Buffer.from("b") },
  ];
  assert.equal(directorFilesHash(files), sha(`${sha("a")}  /home/agent/.claude/skills/director/SKILL.md\n${sha("b")}  /usr/local/bin/nbs-director\n`));
  const command = directorFilesHashCommand();
  assert.match(command, /^sha256sum /);
  assert.match(command, /2>\/dev\/null \| sha256sum \| cut -d ' ' -f 1$/, "a missing file changes the hash, never an error");
  const listed = command.split(" 2>/dev/null")[0].split(" ").slice(1);
  assert.deepEqual(listed, VM_LAYER.map((file) => file.target), "every file of the layer, in its order");
});

test("VM-R18: the probe reads the hash of the director's installed files (required, a hash)", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.ok(script.includes(`echo "director-files=$(${directorFilesHashCommand()})"`), script);
  const lines = (files) =>
    `repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\nclaude-managed=${NOTHING}\ndirector-goals=yes\ndirector-repo=yes\nclaude-trust=yes\nagent-kit=${NOTHING}\nagent-kit-plan=missing\ndirector-session=no\n${files}`;
  const parsed = parseProbe(lines(`director-files=${CURRENT}\n`));
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.value.directorFiles, CURRENT);
  assert.equal(parseProbe(lines("")).ok, false, "required");
  assert.equal(parseProbe(lines("director-files=; rm -rf /\n")).ok, false);
});

test("VM-R18: a VM whose director files are the factory's gets no step (a second run plans nothing)", () => {
  assert.deepEqual(types(planProvisionVm(config, facts)), ["checkClaude"]);
});

test("VM-R18: other director files in the VM (or none) are copied to a staging folder, then installed, last before the Claude check", () => {
  for (const directorFiles of ["e".repeat(64), NOTHING]) {
    const plan = planProvisionVm(config, { ...facts, probe: { ...readyVm, directorFiles } });
    assert.deepEqual(types(plan), ["copyDirectorFiles", "installDirectorFiles", "checkClaude"]);
    const copy = plan.actions[0];
    assert.equal(VM_DIRECTOR_FILES_DIR, "/home/agent/.local/share/nbs/director-files");
    assert.equal(copy.from, "/tmp/nbs-director-files-x");
    assert.equal(copy.to, VM_DIRECTOR_FILES_DIR);
    for (const action of plan.actions) {
      assert.ok(action.timeoutMinutes > 0, action.type);
      assert.ok(describeAction(action).length > 0, action.type);
    }
    assert.match(describeAction(plan.actions[1]), /director/);
  }
});

test("VM-R18: the staged copy mirrors the host's, by content, never through a link", () => {
  const args = copyDirectorFilesArgs(planProvisionVm(config, stale).actions[0]);
  assert.ok(args.includes("--delete"));
  assert.ok(args.includes("--checksum"));
  assert.equal(args.at(-2), "/tmp/nbs-director-files-x/");
  assert.equal(args.at(-1), `agent@192.168.122.50:${VM_DIRECTOR_FILES_DIR}/`);
  assert.ok(args.some((arg) => arg.startsWith("--rsync-path=") && arg.includes(`test ! -L ${VM_DIRECTOR_FILES_DIR}`)));
});

test("VM-R18: the install puts each file at the image's path, root-owned with its mode, from the staged copy", () => {
  const { script } = installOf(planProvisionVm(config, stale));
  for (const file of VM_LAYER) {
    assert.ok(script.includes(`sudo -n install -D -m ${file.mode} -o root -g root "$d"/${file.source} ${file.target}`), file.target);
  }
  assert.ok(script.includes(`d='${VM_DIRECTOR_FILES_DIR}'`));
  assert.match(script, /systemctl --user daemon-reload/, "the unit template may have changed");
});

test("VM-R18: the install refuses while the director runs (its service or its tmux session): what differs is listed, nothing changes, exit 3", () => {
  const { script } = installOf(planProvisionVm(config, stale));
  const service = script.indexOf("systemctl --user show nbs-director@shop.service -p ActiveState");
  const tmux = script.indexOf('tmux has-session -t "=director-shop"');
  const install = script.indexOf("sudo -n install");
  assert.ok(service >= 0 && tmux >= 0, "both ways a director runs");
  assert.ok(install > service && install > tmux, "checked before anything is installed");
  assert.match(script.slice(0, install), /exit 3/);
  assert.match(script.slice(0, install), /cmp -s/, "the files that would change are named");
});

test("VM-R18: the install records the factory's commit in the VM, then checks the installed files are the factory's", () => {
  const { script } = installOf(planProvisionVm(config, stale));
  assert.equal(DIRECTOR_FILES_STAMP, "/etc/nbs/director-files");
  const install = script.lastIndexOf("sudo -n install -D");
  const tail = script.slice(install);
  assert.ok(tail.includes(`commit=${COMMIT}`), "the commit installed");
  assert.ok(tail.includes(DIRECTOR_FILES_STAMP));
  assert.ok(script.trimEnd().split("\n").at(-1).includes(directorFilesHashCommand()), "checked last");
  assert.ok(script.trimEnd().split("\n").at(-1).includes(CURRENT), "against the host's hash");
});

test("VM-R18: a running director with files to bring is a note naming the way to stop it; nothing to bring, nothing said", () => {
  const running = planProvisionVm(config, { ...stale, probe: { ...stale.probe, directorSession: true } });
  assert.deepEqual(running.stops, []);
  assert.match(running.notes.join("\n"), /the director runs in nbs-shop.*no director file.*nbs director stop shop/i);
  const idle = planProvisionVm(config, { ...facts, probe: { ...readyVm, directorSession: true } });
  assert.doesNotMatch(idle.notes.join("\n"), /no director file/);
});

test("VM-R18: the files installed are the committed ones: local changes are a note, an unreadable file stops before the VM is changed", () => {
  const dirty = planProvisionVm(config, { ...stale, directorFilesDirty: true });
  assert.match(dirty.notes.join("\n"), /skills\/director has uncommitted changes.*last commit/);
  assert.doesNotMatch(planProvisionVm(config, stale).notes.join("\n"), /uncommitted changes/);
  const broken = planProvisionVm(config, { ...stale, directorFilesError: "skills/director/TASK.md: not in the last commit" });
  assert.deepEqual(broken.actions, []);
  assert.match(broken.stops.join("\n"), /skills\/director\/TASK\.md: not in the last commit/);
});

test("AGC-R8, VM-R18: the director's guard sees the loop service, not only the old tmux session", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  const line = script.split("\n").find((candidate) => candidate.includes('echo "director-session='));
  assert.ok(line.includes("systemctl --user show nbs-director@shop.service -p ActiveState"), line);
  assert.ok(line.includes('tmux has-session -t "=director-shop"'), line);
  const kit = planProvisionVm(config, { ...facts, probe: { ...readyVm, agentKitPlan: "changes" } }).actions.find((action) => action.type === "bringAgentKit");
  const guard = kit.script.indexOf("systemctl --user show nbs-director@shop.service -p ActiveState");
  assert.ok(guard >= 0 && guard < kit.script.indexOf('install.mjs" --tool "$t" --vm ||'), "the kit step checks the service before it installs");
  const note = planProvisionVm(config, { ...facts, probe: { ...readyVm, agentKitPlan: "changes", directorSession: true } }).notes.join("\n");
  assert.match(note, /nbs director stop shop/, "the way to stop a service, not tmux kill-session alone");
});

test("VM-R19: provision-vm never copies the project kit into the checkout, with or without an AGENTS.md there", () => {
  const fresh = planProvisionVm(config, { ...facts, probe: { ...readyVm, repo: false, origin: "", hostKey: "" } });
  assert.deepEqual(types(fresh), ["trustHost", "cloneRepo", "checkClaude"]);
  assert.doesNotMatch(fresh.notes.join("\n"), /project kit|uncommitted/);
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.doesNotMatch(script, /AGENTS\.md/, "the checkout isn't looked at for the kit");
  assert.doesNotMatch(script, /^echo "kit=/m);
  assert.throws(() => describeAction({ type: "installKit", name: "nbs-shop", dir: "/home/agent/shop" }), /installKit/, "the action is gone");
});

// ---- CMD-R16: nbs start ----
const startVm = { repo: true, goals: true, director: false, branch: "main", clean: true, service: true };
const project = { name: "shop" };

test("CMD-R16: nbs start's probe reads the hash of the director's installed files; a value that isn't a hash reads as none", () => {
  assert.ok(vmProbeScript("shop").includes(`echo "director-files=$(${directorFilesHashCommand()})"`));
  const answer = (files) => `repo=yes\ngoals=yes\nservice=yes\ndirector=no\nenabled=no\nbranch=main\nclean=yes\n${files}`;
  assert.equal(parseVmProbe(answer(`director-files=${CURRENT}\n`)).value.directorFiles, CURRENT);
  assert.equal(parseVmProbe(answer("director-files=\x1b[2J\n")).value.directorFiles, undefined);
  assert.equal(parseVmProbe(answer("")).ok, true, "an older probe's answer has none");
});

test("CMD-R16: nbs start says when the VM's director files are not the factory's, and how to bring them", () => {
  const behind = planStartVm(project, { ...startVm, directorFiles: "e".repeat(64) }, { directorFilesHash: CURRENT });
  assert.deepEqual(behind.stops, [], "a note, never a stop");
  assert.match(behind.notes.join("\n"), /director's files in nbs-shop are not this factory's.*provision-vm\.mjs shop/);
  assert.deepEqual(types(behind), ["updateMain", "startDirector"], "the director still starts");
  for (const [vm, host] of [
    [{ ...startVm, directorFiles: CURRENT }, { directorFilesHash: CURRENT }],
    [{ ...startVm, directorFiles: "e".repeat(64) }, {}],
    [startVm, { directorFilesHash: CURRENT }],
  ]) {
    assert.doesNotMatch(planStartVm(project, vm, host).notes.join("\n"), /not this factory's/);
  }
  assert.doesNotMatch(planStartVm(project, startVm).notes.join("\n"), /not this factory's/, "the host's facts are optional");
});
