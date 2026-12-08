import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { BUILD_UNIT, CHEZMOI_DATA, VM_LAYER, DOTFILES_PENDING, FAILURE_MARKER, MANAGED_SETTINGS, PACKAGES, SUCCESS_MARKER, buildMetaData, buildUserData, guestBuildScript } from "./base-image-content.mjs";

const inputs = {
  arch: "x64",
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "b".repeat(64) } },
  ccusage: { version: "20.1.2" },
  chezmoi: { version: "2.74.2", sha256: { amd64: "e".repeat(64) } },
};
const script = guestBuildScript(inputs);

test("IMG-R8: the guest script is valid bash", () => {
  execFileSync("bash", ["-n"], { input: script });
});

test("IMG-R5: the guest script stops at the first error and reports on the status disk and the serial console", () => {
  assert.match(script, /^set -euo pipefail$/m);
  assert.match(script, /^trap finish EXIT$/m, "any exit reports and powers off");
  assert.match(script, new RegExp(`report "${FAILURE_MARKER} exit`));
  assert.match(script, /systemctl poweroff --no-block/);
  assert.match(script, /^\[ -b "\$STATUS_DISK" \]$/m, "a missing status disk fails the build at once");
  assert.match(script, new RegExp(`report "${SUCCESS_MARKER} node=24.23.0 claude-code=2.1.330 ccusage=20.1.2 chezmoi=2.74.2`));
  assert.match(script, /^STATUS_DISK=\/dev\/disk\/by-id\/virtio-nbs-status$/m);
  assert.match(script, /dd of="\$STATUS_DISK" conv=notrunc/, "the result is also written on the status disk (IMG-D1)");
  assert.ok(script.lastIndexOf(SUCCESS_MARKER) > script.indexOf("cloud-init clean"), "success is reported after the cleanup");
});

test("IMG-R6: packages, docker group, unattended upgrades without reboot", () => {
  assert.ok(script.includes(`install -y ${PACKAGES.join(" ")}`));
  assert.match(script, /apt-get -o DPkg::Lock::Timeout=600/);
  assert.match(script, /Unattended-Upgrade "1"/);
  assert.match(script, /\/etc\/profile.d\/nbs-node.sh/);
  assert.match(script, /useradd --create-home --shell \/bin\/bash --groups docker agent/);
  assert.match(script, /passwd --lock agent/);
  assert.match(script, /Automatic-Reboot "false"/);
  assert.doesNotMatch(script, /^[^#]*\bsudo\b/m, "no command uses sudo");
});

test("IMG-R6: Node, Claude Code are downloaded at the pinned version and checked", () => {
  assert.match(script, /nodejs\.org\/dist\/v24\.23\.0\/node-v24\.23\.0-linux-x64\.tar\.xz/);
  assert.match(script, new RegExp(`"${"a".repeat(64)}  /tmp/node.tar.xz" \\| sha256sum --check --strict`));
  assert.match(script, /claude-code-releases\/2\.1\.330\/linux-x64\/claude/);
  assert.match(script, new RegExp(`${"b".repeat(64)}  \\$HOME/.claude/downloads/claude-2.1.330" \\| sha256sum --check --strict`));
});

test("IMG-R6: ccusage and the venv are installed for the agent, never globally", () => {
  assert.match(script, /claude --version \| grep -F 2.1.330/, "the installed Claude Code is the pinned version");
  assert.match(script, /npm install --no-fund --no-audit --ignore-scripts --prefix ~\/.local\/share\/nbs\/ccusage ccusage@20\.1\.2/);
  assert.doesNotMatch(script, /npm install (-g|--global)/);
  assert.doesNotMatch(script, /install\.mjs --tool claude/, "the agent configuration comes from the dotfiles (IMG-Q6)");
  assert.match(script, /python3 -m venv ~\/.agent-workflow\/venv/);
});

test("IMG-R7: the identity is cleared and the build files removed", () => {
  for (const step of ["rm -f /etc/ssh/ssh_host_*", "cloud-init clean --logs --machine-id", "/opt/nbs/build", "rm -rf /var/log/journal/*", "/home/agent/.npm", "rm -rf ~/.claude/downloads"]) assert.ok(script.includes(step), step);
});

test("IMG-R7: the user-data creates no user and holds no key or password", () => {
  const userData = buildUserData(script, Buffer.from("archive").toString("base64"));
  assert.match(userData, /^#cloud-config\n/);
  assert.match(userData, /^users: \[\]$/m);
  assert.doesNotMatch(userData, /ssh_authorized_keys|passwd:|chpasswd|password:/);
  assert.ok(userData.includes(Buffer.from(script).toString("base64")), "the script is embedded as written");
  assert.match(userData, /- \[systemctl, start, --no-block, nbs-build.service\]/);
  assert.ok(userData.includes(Buffer.from(BUILD_UNIT).toString("base64")), "the unit is embedded");
});

test("IMG-R8: meta-data names the build instance", () => {
  assert.equal(buildMetaData("20261202T0300Z"), "instance-id: nbs-build-20261202T0300Z\nlocal-hostname: nbs-build\n");
});

test("IMG-R7: the build runs after cloud-init has finished, so cleaning its state is final", () => {
  assert.match(BUILD_UNIT, /^After=cloud-final\.service/m);
  assert.match(BUILD_UNIT, /^Type=oneshot$/m);
});

test("IMG-Q4: the agent gets sudo without a password, checked by visudo", () => {
  assert.match(script, /'agent ALL=\(ALL\) NOPASSWD:ALL' > \/etc\/sudoers\.d\/90-nbs-agent/);
  assert.match(script, /^visudo -cf \/etc\/sudoers\.d\/90-nbs-agent$/m);
});

test("IMG-R10: chezmoi is downloaded at the pinned version and checked", () => {
  assert.match(script, /chezmoi\/releases\/download\/v2\.74\.2\/chezmoi_2\.74\.2_linux_amd64\.tar\.gz/);
  assert.match(script, new RegExp(`"${"e".repeat(64)}  /tmp/chezmoi.tar.gz" \\| sha256sum --check --strict`));
  assert.match(script, /^HOME=\/root chezmoi --version \| grep -F 2\.74\.2/m, "chezmoi needs HOME, unset for root in a systemd unit");
});

test("IMG-R9, R11: the dotfiles are applied as the agent, without prompts, common profile only", () => {
  assert.equal(CHEZMOI_DATA, "[data]\n    workstation = false\n    desktop = false\n    gaming = false\n    factoryVm = true\n");
  assert.ok(script.includes(`printf '%s' '${CHEZMOI_DATA}' > /home/agent/.config/chezmoi/chezmoi.toml`), "the answers are written before init, which then asks nothing");
  assert.match(script, /^tar -xzf \/opt\/nbs\/build\/dotfiles\.tar\.gz -C \/home\/agent\/\.local\/share\/chezmoi --no-same-owner\nchown -R agent:agent \/home\/agent\/\.local$/m, "the archive is root-only: root unpacks, the agent owns the result");
  assert.match(script, /runuser -u agent -- .*\{ chezmoi init --no-tty <\/dev\/null && chezmoi apply --no-tty <\/dev\/null; \} > ~\/\.local\/share\/nbs\/dotfiles-apply\.log 2>&1/);
  assert.ok(script.indexOf("chezmoi.toml") < script.indexOf("chezmoi init"));
  assert.match(script, /tail -n 30 "\$STEP_LOG"/, "a failed apply reports the end of its output");
  assert.ok(script.indexOf("chezmoi apply") > script.indexOf("claude-code-releases"), "the pinned Claude Code is installed first, so the dotfiles skip it");
});

test("IMG-R11: tools the dotfiles report as not installed fail the build", () => {
  assert.equal(DOTFILES_PENDING, "STILL PENDING");
  assert.match(script, /if grep -qF "STILL PENDING" \/home\/agent\/\.local\/share\/nbs\/dotfiles-apply\.log; then\n  report "NBS-BUILD-FAILED dotfiles: .*\n  exit 1\nfi/);
});

test("IMG-R12, IMG-R15: the VM's managed settings run Claude Code without permission prompts, unattended", () => {
  assert.deepEqual(JSON.parse(MANAGED_SETTINGS), { permissions: { defaultMode: "bypassPermissions" }, env: { AGENT_WORKFLOW_UNATTENDED: "1" } });
  assert.ok(script.includes(`printf '%s' '${MANAGED_SETTINGS.trim()}' > /etc/claude-code/managed-settings.json`));
});

test("IMG-R13: the build proves the tools work before reporting success", () => {
  for (const check of ["codex --version", 'test -z "$(mise ls --missing)"', 'test -z "$(chezmoi diff --exclude=scripts)"', 'node -e "process.exit(require(process.argv[1]).permissions?.ask?.length ? 1 : 0)" ~/.claude/settings.json']) assert.ok(script.includes(check), check);
  assert.ok(script.indexOf("mise ls --missing") < script.lastIndexOf(SUCCESS_MARKER));
});

const layerInputs = {
  ...inputs,
  vmLayer: [
    { target: "/home/agent/.claude/skills/director/SKILL.md", mode: "644", base64: Buffer.from("---\nname: director\n---\n").toString("base64") },
    { target: "/usr/local/bin/nbs-director", mode: "755", base64: Buffer.from("#!/bin/bash\necho hi\n").toString("base64") },
  ],
};
const layerScript = guestBuildScript(layerInputs);

test("IMG-R14: the factory's VM layer is the director skill and its launcher, both present in this repo", () => {
  // DIR-S2b: plus the director's loop service (its scripts next to the skill, and its unit), checked below.
  const service = (file) => file.source.endsWith(".mjs") || file.source.endsWith(".service");
  assert.deepEqual(VM_LAYER.filter((file) => !service(file)).map((file) => [file.source, file.target, file.mode]), [
    ["skills/director/SKILL.md", "/home/agent/.claude/skills/director/SKILL.md", "644"],
    // DIR-S3: the task session's rules (DIR-D17).
    ["skills/director/TASK.md", "/home/agent/.claude/skills/director/TASK.md", "644"],
    ["skills/director/nbs-director", "/usr/local/bin/nbs-director", "755"],
  ]);
  for (const file of VM_LAYER) assert.ok(existsSync(new URL(`../../${file.source}`, import.meta.url)), file.source);
});

test("IMG-R14: each layer file is written from its content, root-owned with its mode, after the dotfiles are applied", () => {
  execFileSync("bash", ["-n"], { input: layerScript });
  const applied = layerScript.indexOf("chezmoi apply");
  for (const file of layerInputs.vmLayer) {
    const write = layerScript.indexOf(`printf '%s' '${file.base64}' | base64 -d > ${file.target}`);
    assert.ok(write > applied, `${file.target} written after chezmoi apply`);
    assert.ok(layerScript.includes(`chown root:root ${file.target}`), `${file.target} owned by root`);
    assert.ok(layerScript.includes(`chmod ${file.mode} ${file.target}`), `${file.target} mode ${file.mode}`);
  }
  assert.match(layerScript, /install -d -m 755 -o root -g root \/home\/agent\/\.claude\/skills\/director/);
});

test("IMG-R13, R14: the validation checks the layer: the skill is there, the launcher is valid bash", () => {
  assert.match(layerScript, /test -s \/home\/agent\/\.claude\/skills\/director\/SKILL\.md/);
  assert.match(layerScript, /bash -n \/usr\/local\/bin\/nbs-director/);
  assert.ok(layerScript.indexOf("bash -n /usr/local/bin/nbs-director") < layerScript.indexOf("cloud-init clean"));
});

// Added after review (the IMG-R14 tests above are the approved ones, unchanged).
test("IMG-R14: folders the build creates in the agent's home stay the agent's; only the skill's own folder is root's", () => {
  const skills = layerScript.indexOf("install -d -o agent -g agent /home/agent/.claude/skills\n");
  const leaf = layerScript.indexOf("install -d -m 755 -o root -g root /home/agent/.claude/skills/director");
  assert.ok(skills > 0 && skills < leaf, "~/.claude/skills created as the agent, before the root-owned leaf");
  assert.ok(layerScript.includes("install -d -o agent -g agent /home/agent/.claude\n"));
  assert.ok(!layerScript.includes("install -d -m 755 -o root -g root /usr/local/bin"), "nothing outside the home is created");
  assert.ok(layerScript.includes("test -s /usr/local/bin/nbs-director"), "every file is checked for content");
});

test("IMG-R15: after the dotfiles (checked fully applied first), the build removes the read restriction from the agent's settings", async () => {
  const { removeBlockReadsCommand } = await import("./vm-claude-settings.mjs");
  const removal = script.indexOf(removeBlockReadsCommand("/home/agent/.claude/settings.json"));
  assert.ok(removal > script.indexOf("chezmoi apply --no-tty"), "after the dotfiles");
  assert.ok(script.indexOf('test -z "$(chezmoi diff --exclude=scripts)"') > script.indexOf("chezmoi apply --no-tty"));
  assert.ok(script.indexOf('test -z "$(chezmoi diff --exclude=scripts)"') < removal, "the dotfiles' check sees them as applied, before the factory's change");
  // As the agent, never root: the file stays the agent's.
  const line = script.split("\n").find((candidate) => candidate.includes(removeBlockReadsCommand("/home/agent/.claude/settings.json")));
  assert.match(line, /^runuser -u agent -- env HOME=\/home\/agent /);
});

test("IMG-R15: the build checks the factory's settings before reporting success, and reports env-guard's unattended answer", async () => {
  const { GUARD_CHECK_COMMAND } = await import("./vm-claude-settings.mjs");
  const success = script.lastIndexOf(SUCCESS_MARKER);
  for (const check of [
    `cmp -s /etc/claude-code/managed-settings.json <(printf '%s' '${MANAGED_SETTINGS.trim()}')`,
    "! grep -q blockReadsOutsideWorkingDirectories /home/agent/.claude/settings.json",
  ]) {
    assert.ok(script.includes(check), check);
    assert.ok(script.indexOf(check) < success, check);
  }
  // As the agent (its HOME, its env-guard).
  const guardLine = script.split("\n").find((candidate) => candidate.includes(GUARD_CHECK_COMMAND));
  assert.match(guardLine ?? "", /^runuser -u agent -- env HOME=\/home\/agent /);
  assert.match(script.slice(success), /env-guard-unattended=\$\(cat \/home\/agent\/\.local\/share\/nbs\/env-guard-unattended\.txt\)/);
});

// DIR-S2b (spec docs/specs/DIR-director.md, Contracts, "The loop service").
test("DIR-S2b: the layer holds the loop's scripts, every one, next to the skill, root's, never a test", async () => {
  const { readdirSync } = await import("node:fs");
  const folder = new URL("../../skills/director/", import.meta.url);
  const scripts = [
    ...readdirSync(folder).filter((name) => name.endsWith(".mjs") && !/\.(test|integration|testhost)\.mjs$/.test(name)),
    ...readdirSync(new URL("lib/", folder)).filter((name) => name.endsWith(".mjs") && !/\.(test|integration|testhost)\.mjs$/.test(name)).map((name) => `lib/${name}`),
  ].sort();
  assert.ok(scripts.includes("director-loop.mjs") && scripts.includes("director-gate.mjs") && scripts.includes("lib/tasks.mjs"));
  const layered = VM_LAYER.filter((file) => file.source.endsWith(".mjs"));
  assert.deepEqual(layered.map((file) => file.source.slice("skills/director/".length)).sort(), scripts);
  for (const file of layered) {
    assert.equal(file.target, `/home/agent/.claude/${file.source}`);
    assert.equal(file.mode, "644");
  }
});

test("DIR-S2b: the layer holds the loop's unit template, in systemd's user folder, root's", () => {
  const units = VM_LAYER.filter((file) => file.source.endsWith(".service"));
  assert.equal(units.length, 1);
  const unit = units[0];
  assert.deepEqual([unit.source, unit.target, unit.mode], ["skills/director/nbs-director@.service", "/etc/systemd/user/nbs-director@.service", "644"]);
});

test("DIR-S2b: the unit runs the loop with the image's Node, in the checkout, restarted after a failure, its sessions ended with it", () => {
  const text = readFileSync(new URL("../../skills/director/nbs-director@.service", import.meta.url), "utf8");
  const lines = text.split("\n").map((line) => line.trim());
  for (const line of [
    "ExecStart=/opt/nbs/node/bin/node %h/.claude/skills/director/director-loop.mjs %i",
    "WorkingDirectory=%h/%i",
    "Environment=PATH=/opt/nbs/node/bin:%h/.local/bin:%h/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin",
    "Restart=on-failure",
    "RestartSec=60",
    "TimeoutStopSec=60",
    "WantedBy=default.target",
  ]) assert.ok(lines.includes(line), `missing: ${line}`);
  assert.ok(!lines.some((line) => line.startsWith("KillMode=")), "DIR-D16: systemd's default kill mode");
});

test("DIR-S2b: the skill's folders under the home stay root's, the lib folder too; the agent lingers; the scripts are checked by Node", () => {
  const layerScript = guestBuildScript({ ...inputs, vmLayer: VM_LAYER.map((file) => ({ target: file.target, mode: file.mode, base64: "eAo=" })) });
  execFileSync("bash", ["-n"], { input: layerScript });
  assert.match(layerScript, /install -d -m 755 -o root -g root \/home\/agent\/\.claude\/skills\/director\/lib\n/);
  assert.ok(!layerScript.includes("install -d -o agent -g agent /home/agent/.claude/skills/director\n"), "the skill's own folder never handed to the agent");
  const root = layerScript.indexOf("install -d -m 755 -o root -g root /home/agent/.claude/skills/director\n");
  assert.ok(root >= 0);
  assert.match(layerScript, /install -d -m 755 \/var\/lib\/systemd\/linger/);
  assert.match(layerScript, /touch \/var\/lib\/systemd\/linger\/agent/);
  assert.match(layerScript, /\/opt\/nbs\/node\/bin\/node --check \/home\/agent\/\.claude\/skills\/director\/director-loop\.mjs/);
  assert.ok(layerScript.indexOf("touch /var/lib/systemd/linger/agent") < layerScript.indexOf("cloud-init clean"));
});

test("IMG-R19 (user, 2026-12-08): the image trusts all of /home/agent, as agent, after the dotfiles, and checks it before success", async () => {
  const { removeBlockReadsCommand, trustHomeCommand, trustHomeCheckCommand } = await import("./vm-claude-settings.mjs");
  const write = script.indexOf(trustHomeCommand("/home/agent"));
  assert.ok(write > 0, "the trust is written");
  assert.ok(write > script.indexOf(removeBlockReadsCommand("/home/agent/.claude/settings.json")), "after the dotfiles and their check");
  const line = script.split("\n").find((candidate) => candidate.includes(trustHomeCommand("/home/agent")));
  assert.match(line, /^runuser -u agent -- env HOME=\/home\/agent /, "as the agent: the file stays the agent's");
  const success = script.lastIndexOf(SUCCESS_MARKER);
  const check = script.indexOf(trustHomeCheckCommand("/home/agent"));
  assert.ok(check > write && check < success, "checked before the success line");
  assert.match(script.slice(check, success), /FAILURE|exit 1/, "a failed check fails the build");
});

test("IMG-R7, IMG-R19: no Claude identity is left in the image's ~/.claude.json", async () => {
  const { trustHomeCommand } = await import("./vm-claude-settings.mjs");
  const success = script.lastIndexOf(SUCCESS_MARKER);
  const lines = script.split("\n");
  const check = lines.find((line) => line.includes("/home/agent/.claude.json") && line.includes('"userID"') && line.includes('"machineID"') && !line.trimStart().startsWith("#"));
  assert.ok(check, "a command reads the file and refuses either key");
  const at = script.indexOf(check);
  assert.ok(at > script.indexOf(trustHomeCommand("/home/agent")), "after the trust is written");
  assert.match(check + script.slice(at + check.length, success), /FAILURE|exit 1/, "a found identity fails the build");
  assert.ok(at < success);
});
