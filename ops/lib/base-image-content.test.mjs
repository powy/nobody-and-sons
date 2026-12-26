import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { DOCKER_DAEMON_JSON, JOURNALD_CONF, TMPFILES_CONF, AGENT_APT_TOOLS, AGENT_PROFILE, BUILD_UNIT, KIT_DIR, VM_LAYER, FAILURE_MARKER, MANAGED_SETTINGS, PACKAGES, SUCCESS_MARKER, buildMetaData, buildUserData, guestBuildScript } from "./base-image-content.mjs";

const inputs = {
  arch: "x64",
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "b".repeat(64) } },
  ccusage: { version: "20.1.2" },
  mise: { version: "2026.12.5", sha256: { "linux-x64": "f".repeat(64) } },
  codex: { version: "0.174.0", sha256: { "linux-x64": "1".repeat(64) } },
  uv: { version: "0.13.13" },
  kitTree: "0123456789abcdef0123456789abcdef01234567",
  gitIdentity: { name: "Ada O'Lovelace", email: "ada@users.noreply.github.com" },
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
  assert.match(script, new RegExp(`report "${SUCCESS_MARKER} node=24.23.0 claude-code=2.1.330 ccusage=20.1.2 mise=2026.12.5 codex=0.174.0 uv=0.13.13 kit=0123456789abcdef0123456789abcdef01234567`));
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

test("IMG-R6: buildx is installed with Docker's other packages", () => {
  const install = script.split("\n").find((line) => line.includes(" install -y ")).split(" ");
  for (const name of ["docker.io", "docker-buildx", "docker-compose-v2"]) assert.ok(install.includes(name), name);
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

test("IMG-R12, IMG-R15, AGC-D12: the VM's managed settings run Claude Code without permission prompts, unattended, with no permission rule but theirs", () => {
  assert.deepEqual(JSON.parse(MANAGED_SETTINGS), { permissions: { defaultMode: "bypassPermissions" }, allowManagedPermissionRulesOnly: true, env: { AGENT_WORKFLOW_UNATTENDED: "1" } });
  assert.ok(script.includes(`printf '%s' '${MANAGED_SETTINGS.trim()}' > /etc/claude-code/managed-settings.json`));
});

test("IMG-R13: the build proves the tools work before reporting success", () => {
  for (const check of ["codex --version", 'test -z "$(mise ls --missing)"', 'node -e "process.exit(require(process.argv[1]).permissions?.ask?.length ? 1 : 0)" ~/.claude/settings.json']) assert.ok(script.includes(check), check);
  assert.ok(script.indexOf("mise ls --missing") < script.lastIndexOf(SUCCESS_MARKER));
});

// The build's own buildx lines, run by bash with `runuser` (the agent's docker) replaced by `agentDocker`.
const runBuildxCheck = (agentDocker) => {
  const check = script.split("\n").find((line) => line.startsWith("buildx=$("));
  assert.ok(check, "the build reads buildx's version");
  assert.ok(check.includes("docker buildx version"), "from the agent's docker, not from the package list");
  const stubs = `set -euo pipefail\nreport() { echo "$*"; }\nrunuser() { ${agentDocker}; }\n`;
  return spawnSync("bash", ["-c", `${stubs}${check}\necho "docker-buildx=$buildx"`], { encoding: "utf8" });
};

test("IMG-R13: the build's proof line names the version of buildx the agent's docker answers", () => {
  const run = runBuildxCheck('echo "github.com/docker/buildx 0.30.1 0.30.1-0ubuntu1~24.04.1"');
  assert.deepEqual([run.status, run.stdout], [0, "docker-buildx=0.30.1\n"]);
  const proof = script.split("\n").find((line) => line.startsWith(`report "${SUCCESS_MARKER} `));
  assert.match(proof, / docker-buildx=\$buildx /);
  assert.ok(script.indexOf("\nbuildx=$(") > script.indexOf("useradd --create-home"), "read once the agent exists");
  assert.ok(script.indexOf("\nbuildx=$(") < script.indexOf(proof), "read before it is reported");
});

test("IMG-R13: a docker without buildx, or one that names no version, fails the build with its reason", () => {
  for (const agentDocker of ['echo "docker: unknown command: docker buildx" >&2; return 1', "true"]) {
    const run = runBuildxCheck(agentDocker);
    assert.equal(run.status, 1, agentDocker);
    assert.match(run.stdout, new RegExp(`^${FAILURE_MARKER} .*buildx`), agentDocker);
  }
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
    // FLW-S4: the correction session's rules (FLW-R9).
    ["skills/director/CORRECTION.md", "/home/agent/.claude/skills/director/CORRECTION.md", "644"],
    ["skills/director/nbs-director", "/usr/local/bin/nbs-director", "755"],
  ]);
  for (const file of VM_LAYER) assert.ok(existsSync(new URL(`../../${file.source}`, import.meta.url)), file.source);
});

test("IMG-R14: each layer file is written from its content, root-owned with its mode, after the kit is installed", () => {
  execFileSync("bash", ["-n"], { input: layerScript });
  const applied = layerScript.lastIndexOf("install.mjs --tool");
  for (const file of layerInputs.vmLayer) {
    const write = layerScript.indexOf(`printf '%s' '${file.base64}' | base64 -d > ${file.target}`);
    assert.ok(write > applied, `${file.target} written after install.mjs --vm`);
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
    "StartLimitIntervalSec=3600", // DSK-R4, DSK-Q5
    "StartLimitBurst=5",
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

test("IMG-R19 (user, 2026-12-08): the image trusts all of /home/agent, as agent, after the kit, and checks it before success", async () => {
  const { trustHomeCommand, trustHomeCheckCommand } = await import("./vm-claude-settings.mjs");
  const write = script.indexOf(trustHomeCommand("/home/agent"));
  assert.ok(write > 0, "the trust is written");
  assert.ok(write > script.lastIndexOf("install.mjs --tool"), "after the kit's install");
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

// --- AGC-S3: the factory's configuration, not the dotfiles (docs/specs/AGC-vm-agent-config.md) ---

const agentLine = (needle) => script.split("\n").find((line) => line.includes(needle) && !line.trimStart().startsWith("#")) ?? "";

test("AGC-R7: no dotfiles: nothing of chezmoi in the build or the user-data", () => {
  assert.doesNotMatch(script, /chezmoi|dotfiles/i);
  assert.doesNotMatch(buildUserData(script, "S0lU"), /chezmoi|dotfiles/i);
});

test("AGC-R7: the agents' CLI tools come from apt, from the factory's list; no gh, no shell niceties", () => {
  assert.deepEqual(AGENT_APT_TOOLS, ["git", "tmux", "ripgrep", "fd-find", "jq", "curl", "wget", "rsync", "zip", "unzip", "7zip", "tree", "shellcheck", "shfmt", "entr", "lsof", "dnsutils", "openssh-client"]);
  for (const name of AGENT_APT_TOOLS) assert.ok(PACKAGES.includes(name), name);
  for (const left of ["gh", "starship", "atuin", "zoxide", "eza", "yazi", "lazygit", "fastfetch", "btop", "dust", "neovim"]) assert.ok(!PACKAGES.includes(left), left);
});

test("AGC-R7: mise is a pinned release binary, checked, for every account; uv comes through mise at its pin", () => {
  assert.match(script, /jdx\/mise\/releases\/download\/v2026\.12\.5\/mise-v2026\.12\.5-linux-x64\.tar\.gz/);
  assert.match(script, new RegExp(`"${"f".repeat(64)}  /tmp/mise.tar.gz" \\| sha256sum --check --strict`));
  assert.match(script, /^install -m 755 \/tmp\/mise\/mise\/bin\/mise \/usr\/local\/bin\/mise$/m);
  assert.match(script, /mise --version \| grep -F 2026\.12\.5/);
  assert.match(agentLine("mise use --global uv@0.13.13"), /^runuser -u agent -- /, "uv for the agent, at its pin");
});

test("AGC-R7: Codex is a pinned release binary in the agent's ~/.local/bin, checked; never a global npm install", () => {
  assert.match(script, /openai\/codex\/releases\/download\/rust-v0\.174\.0\/codex-x86_64-unknown-linux-musl\.tar\.gz/);
  const line = agentLine("codex-x86_64-unknown-linux-musl.tar.gz");
  assert.match(line, /^runuser -u agent -- /);
  assert.ok(line.includes(`"${"1".repeat(64)}  $HOME/.local/share/nbs/codex.tar.gz" | sha256sum --check --strict`), line);
  assert.match(line, /install -m 755 [^;]*codex-x86_64-unknown-linux-musl ~\/\.local\/bin\/codex/);
  assert.match(line, /~\/\.local\/bin\/codex --version \| grep -F 0\.174\.0/);
  assert.doesNotMatch(script, /npm install (-g|--global)/);
});

test("AGC-R7: the kit tree is unpacked root-owned, then installed as the agent with --vm for Claude Code and Codex, and a second run plans nothing", () => {
  assert.equal(KIT_DIR, "/opt/nbs/kit");
  assert.match(script, /^tar -xzf \/opt\/nbs\/build\/kit\.tar\.gz -C \/opt\/nbs\/kit --no-same-owner$/m);
  assert.match(script, /^chmod -R u=rwX,go=rX \/opt\/nbs\/kit$/m, "readable by the agent, written only by root");
  for (const tool of ["claude", "codex"]) {
    const install = agentLine(`node /opt/nbs/kit/install.mjs --tool ${tool} --vm`);
    assert.match(install, /^runuser -u agent -- /, tool);
    assert.ok(script.includes(`node /opt/nbs/kit/install.mjs --tool ${tool} --vm --dry-run | grep -qx 'Nothing to do.'`), `${tool}: a second run plans nothing`);
  }
  assert.ok(script.indexOf("install.mjs --tool claude --vm") > script.indexOf("claude-code-releases"), "Claude Code is installed first");
  assert.ok(script.indexOf("install.mjs --tool claude --vm") < script.indexOf("/etc/claude-code/managed-settings.json"));
});

test("AGC-R7: the user-data carries the kit tree's archive, root-only", () => {
  const userData = buildUserData(script, "S0lU");
  assert.match(userData, /- path: \/opt\/nbs\/build\/kit\.tar\.gz\n\s+permissions: "0600"\n\s+encoding: b64\n\s+content: S0lU\n/);
});

test("AGC-R11: the login shell finds the agents' tools: ~/.local/bin and mise's shims, from /etc/profile.d/nbs-agent.sh", () => {
  assert.match(AGENT_PROFILE, /^export PATH="\$HOME\/\.local\/bin:\$PATH"$/m);
  assert.match(AGENT_PROFILE, /mise activate bash --shims/);
  execFileSync("bash", ["-n"], { input: AGENT_PROFILE });
  assert.ok(script.includes("> /etc/profile.d/nbs-agent.sh"), "written by the build");
  // bash -lic: a login and interactive shell, as an agent's terminal (VM-R7's loginShell), so ~/.bashrc counts too.
  const check = `runuser -l agent -c 'bash -ic "claude --version && codex --version && mise --version && uv --version | grep -F 0.13.13 && command -v fd && command -v 7z"'`;
  assert.ok(script.includes(check), "checked through a login shell");
  assert.ok(script.indexOf(check) < script.lastIndexOf(SUCCESS_MARKER));
});

// A check line that fails the build when its test fails: under set -e a line starting with "!" never stops the
// script, so the line itself must carry the failure report.
const FAILS_BUILD = /\|\| \{ report "NBS-BUILD-FAILED [^"]+"; exit 1; \}$/;

test("AGC-R5: the build fails if CLAUDE_CODE_EFFORT_LEVEL is set in the managed settings, the agent's settings or its login environment", () => {
  const success = script.lastIndexOf(SUCCESS_MARKER);
  const envs = script.indexOf("envs=$(runuser -l agent -c 'bash -ic env')");
  assert.ok(envs > 0 && envs < success, "the login and interactive environment is read once");
  for (const check of [
    "! grep -q CLAUDE_CODE_EFFORT_LEVEL /etc/claude-code/managed-settings.json /home/agent/.claude/settings.json",
    `! grep -q '^CLAUDE_CODE_EFFORT_LEVEL=' <<<"$envs"`,
  ]) {
    const line = agentLine(check);
    assert.ok(line.startsWith(check), check);
    assert.match(line, FAILS_BUILD, `${check}: fails the build`);
    assert.ok(script.indexOf(check) < success, check);
  }
  assert.doesNotMatch(MANAGED_SETTINGS, /CLAUDE_CODE_EFFORT_LEVEL/);
});

test("AGC-R13: the build fails if the pinned Claude Code's help doesn't list --model and --effort (read once, then searched)", () => {
  const success = script.lastIndexOf(SUCCESS_MARKER);
  const read = script.indexOf(`help=$(runuser -l agent -c 'bash -ic "claude --help"')`);
  assert.ok(read > 0 && read < success, "the help is read into a variable: grep -q can't break a pipe");
  for (const flag of ["--model", "--effort"]) {
    const line = agentLine(`grep -q -e '${flag}' <<<"$help"`);
    assert.match(line, FAILS_BUILD, flag);
    assert.ok(script.indexOf(line) > read && script.indexOf(line) < success, flag);
  }
});

test("AGC-R7: on arm64, mise and Codex come from their arm64 builds", () => {
  const arm = guestBuildScript({ ...inputs, arch: "arm64", node: { version: "24.23.0", sha256: { "linux-arm64": "a".repeat(64) } }, claudeCode: { version: "2.1.330", sha256: { "linux-arm64": "b".repeat(64) } }, mise: { version: "2026.12.5", sha256: { "linux-arm64": "2".repeat(64) } }, codex: { version: "0.174.0", sha256: { "linux-arm64": "3".repeat(64) } } });
  assert.match(arm, /mise-v2026\.12\.5-linux-arm64\.tar\.gz/);
  assert.match(arm, /rust-v0\.174\.0\/codex-aarch64-unknown-linux-musl\.tar\.gz/);
  assert.match(arm, /install -m 755 [^;]*codex-aarch64-unknown-linux-musl ~\/\.local\/bin\/codex/);
  assert.ok(arm.includes(`"${"2".repeat(64)}  /tmp/mise.tar.gz"`) && arm.includes(`"${"3".repeat(64)}  $HOME/.local/share/nbs/codex.tar.gz"`));
});

test("AGC-R7: a failed agent step (uv, Codex, the kit's install) reports the end of its output", () => {
  const log = "/home/agent/.local/share/nbs/tools.log";
  const set = script.indexOf(`STEP_LOG=${log}`);
  assert.ok(set > 0 && set < script.indexOf("mise use --global"), "STEP_LOG is set before the agent steps");
  for (const needle of ["mise use --global uv@0.13.13", "codex-x86_64-unknown-linux-musl.tar.gz", "node /opt/nbs/kit/install.mjs --tool claude --vm", "node /opt/nbs/kit/install.mjs --tool codex --vm"]) {
    assert.match(agentLine(needle), />> ~\/\.local\/share\/nbs\/tools\.log 2>&1/, needle);
  }
  assert.match(script, /tail -n 30 "\$STEP_LOG"/);
});

// --- AGC-S3 review round 1 (risk and correctness) ---

test("IMG-R5: a check's own failure line is the one the host reads: the exit trap doesn't write over it", () => {
  assert.match(script, /^report\(\) \{[\s\S]*?case "\$1" in NBS-BUILD-FAILED\*\) REPORTED=1 ;; esac[\s\S]*?^\}$/m, "a failure report is remembered");
  assert.match(script, /if \[ "\$code" -ne 0 \] && \[ -z "\$\{REPORTED:-\}" \]; then report "NBS-BUILD-FAILED exit/, "the trap reports only what nothing reported");
});

test("AGC-R11: the factory's Node comes after mise's shims on the login PATH, so a project's own runtime wins", () => {
  assert.ok(script.includes(`echo 'export PATH="$PATH:/opt/nbs/node/bin"' > /etc/profile.d/nbs-node.sh`), "appended, not prepended");
  assert.doesNotMatch(script, /export PATH="\/opt\/nbs\/node\/bin:\$PATH"/);
});

test("AGC-R7: fd and 7z answer to the names agents type", () => {
  assert.ok(script.includes("command -v fd >/dev/null || ln -s /usr/bin/fdfind /usr/local/bin/fd"));
  assert.ok(script.includes("command -v 7z >/dev/null || ln -s /usr/bin/7zz /usr/local/bin/7z"));
  assert.ok(script.indexOf("/usr/local/bin/fd") > script.indexOf(`install -y ${PACKAGES.join(" ")}`));
});

test("AGC-R7: uv's hash is recorded with the tool list, and a failing missing-tool listing fails the build", () => {
  const line = agentLine("mise ls --missing");
  assert.ok(line.includes('mise ls --missing >/dev/null; test -z "$(mise ls --missing)"'), "the listing's own failure stops the build");
  assert.ok(line.includes('sha256sum "$(mise which uv)" >> ~/.local/share/nbs/mise-tools.txt'), "uv's hash in the report");
});

test("AGC-D10, IMG-Q9: the agent's git identity is written as the agent and checked before success", () => {
  const gitconfig = "[user]\n\tname = Ada O'Lovelace\n\temail = ada@users.noreply.github.com\n";
  const write = script.indexOf(`printf '%s' '${Buffer.from(gitconfig).toString("base64")}' | base64 -d > /home/agent/.gitconfig`);
  assert.ok(write > 0, "written from base64: any name is safe");
  assert.ok(script.includes("chown agent:agent /home/agent/.gitconfig"));
  const check = agentLine('[ "$(runuser -u agent -- env HOME=/home/agent git config --global user.email)" = "ada@users.noreply.github.com" ]');
  assert.match(check, FAILS_BUILD);
  assert.ok(script.indexOf(check) > write && script.indexOf(check) < script.lastIndexOf(SUCCESS_MARKER));
});

test("DSK-R5: daemon.json rotates container logs (json-file, 10m x 3) and caps BuildKit's cache", () => {
  const config = JSON.parse(DOCKER_DAEMON_JSON);
  assert.equal(config["log-driver"], "json-file");
  assert.deepEqual(config["log-opts"], { "max-size": "10m", "max-file": "3" });
  assert.deepEqual(config.builder.gc, { enabled: true, defaultMaxUsedSpace: "5GB" });
  assert.equal(config.builder.gc.defaultKeepStorage, undefined, "the old key is a floor on Docker 28+, not a cap");
});

test("DSK-R5: the journal is capped at 500M; tmpfiles ages the known caches by 2 days and never all of /tmp", () => {
  assert.match(JOURNALD_CONF, /^\[Journal\]\nSystemMaxUse=500M\n$/);
  const lines = TMPFILES_CONF.split("\n").filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(lines, ["e /tmp/pytest-of-* - - - 2d", "e /tmp/node-compile-cache - - - 2d"]);
});

test("DSK-R5: the build writes each file's content, restarts Docker, and checks what the daemon took, before the agent's account", () => {
  const files = [["/etc/docker/daemon.json", DOCKER_DAEMON_JSON], ["/etc/systemd/journald.conf.d/nbs.conf", JOURNALD_CONF], ["/etc/tmpfiles.d/nbs.conf", TMPFILES_CONF]];
  for (const [path, content] of files) assert.ok(script.includes(`printf '%s' '${Buffer.from(content, "utf8").toString("base64")}' | base64 -d > ${path}`), path);
  const write = script.indexOf("> /etc/docker/daemon.json");
  const restart = script.indexOf("systemctl restart docker");
  const inspect = script.indexOf("docker inspect -f '{{.HostConfig.LogConfig.Type}}");
  assert.ok(write < restart && restart < inspect && inspect < script.indexOf("useradd"));
});

test("DSK-R5: every check of the limits fails the build, and runs before the build's success marker", () => {
  const lines = script.split("\n");
  const checks = ["systemctl restart docker", "[ \"$(docker inspect -f '{{.HostConfig.LogConfig.Type}}", "jq -e --arg cap '5GB'", "systemd-tmpfiles --clean /etc/tmpfiles.d/nbs.conf"];
  for (const check of checks) {
    const line = lines.find((candidate) => candidate.startsWith(check));
    assert.ok(line, check);
    assert.match(line, FAILS_BUILD, check);
    assert.ok(script.indexOf(line) < script.lastIndexOf(SUCCESS_MARKER), check);
  }
  assert.match(script, /"json-file 10m 3"/);
});

// --- CUT-R8: what the general review needs, when the host asks for it (docs/specs/CUT-cut-and-review-once.md) ---

const reviewInputs = { ...inputs, codex: { ...inputs.codex, helperSha256: { "linux-x64": "9".repeat(64) } }, generalReview: { proofBase64: Buffer.from("// the proof\n").toString("base64") } };
const reviewScript = guestBuildScript(reviewInputs);
const reviewLine = (needle) => reviewScript.split("\n").find((line) => line.includes(needle) && !line.trimStart().startsWith("#")) ?? "";

test("CUT-R8: without the key, the build script is the recorded one, to the byte", () => {
  // Recorded before the key existed. A wanted change of every image changes this file too: write guestBuildScript(inputs) in it.
  const recorded = readFileSync(new URL("./base-image-script.fixture.sh", import.meta.url), "utf8");
  assert.equal(script, recorded);
  assert.equal(guestBuildScript({ ...reviewInputs, generalReview: null }), recorded, "a pinned helper alone adds nothing");
});

test("CUT-R8: with the key, the script is valid bash and installs Codex's helper from Codex's own release, checked, next to codex, as the agent", () => {
  execFileSync("bash", ["-n"], { input: reviewScript });
  const line = reviewLine("codex-code-mode-host");
  assert.match(line, /^runuser -u agent -- /);
  assert.match(line, /openai\/codex\/releases\/download\/rust-v0\.174\.0\/codex-code-mode-host-x86_64-unknown-linux-musl\.tar\.gz/);
  assert.ok(line.includes('"' + "9".repeat(64) + '  $HOME/.local/share/nbs/codex-helper.tar.gz" | sha256sum --check --strict'), line);
  assert.ok(line.indexOf("sha256sum") < line.indexOf("tar -xzf"), "checked before it is unpacked");
  assert.match(line, /install -m 755 [^;]*codex-code-mode-host-x86_64-unknown-linux-musl ~\/\.local\/bin\/codex-code-mode-host;/);
  assert.match(line, /; rm -f [^;]*codex-helper\.tar\.gz [^;]*codex-code-mode-host-x86_64-unknown-linux-musl;/, "nothing of the download stays");
});

test("CUT-R8: with the key, bubblewrap comes from apt, and its AppArmor profile allows /usr/bin/bwrap alone a user namespace", () => {
  assert.match(reviewScript, /^apt-get .* install -y bubblewrap$/m);
  const write = reviewLine("> /etc/apparmor.d/bwrap");
  const profile = Buffer.from(write.match(/printf '%s' '([^']+)'/)[1], "base64").toString("utf8");
  assert.deepEqual(profile.match(/^profile .*$/gm), ["profile bwrap /usr/bin/bwrap flags=(unconfined) {"]);
  assert.match(profile, /^\s+userns,$/m);
  assert.match(reviewLine("apparmor_parser -r /etc/apparmor.d/bwrap"), FAILS_BUILD);
});

test("CUT-R8: the runbook's profile, for a VM made before the key, is the image's", async () => {
  const { BWRAP_PROFILE } = await import("./general-review-image.ts");
  const rules = BWRAP_PROFILE.split("\n").filter((line) => line && !line.startsWith("#")).join("\n");
  assert.ok(readFileSync(new URL("../../docs/runbooks/install-factory.md", import.meta.url), "utf8").includes(rules));
});

test("CUT-R8: the sandbox's proof runs as the agent, once the sandbox is installed and before the cleaning; bubblewrap's version is in the success line", () => {
  const line = reviewLine("proof=$(");
  assert.ok(line.includes("'" + reviewInputs.generalReview.proofBase64 + "' | base64 -d | runuser -u agent -- env HOME=/home/agent "), line);
  assert.ok(line.includes(" node --input-type=module - /home/agent/.local/bin/codex 2>&1)"), line);
  const at = reviewScript.indexOf(line);
  assert.ok(at > reviewScript.indexOf("apparmor_parser -r") && at > reviewScript.indexOf(reviewLine("codex-code-mode-host")), "after the install");
  assert.ok(at < reviewScript.indexOf("# No credential, no cache"), "before the cleaning");
  assert.match(reviewLine("report \"" + SUCCESS_MARKER + " "), / bubblewrap=\$\(bwrap --version/);
});

test("CUT-R8: a failed proof fails the build with the end of its output; a good one lets it go on", () => {
  const run = (agent) => spawnSync("bash", ["-c", "set -euo pipefail\nreport() { echo \"$*\"; }\nrunuser() { cat >/dev/null; " + agent + "; }\n" + reviewLine("proof=$(") + "\necho went-on"], { encoding: "utf8" });
  const failed = run('echo "host executable was not found" >&2; return 1');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, new RegExp("^" + FAILURE_MARKER + " .*sandbox.*host executable was not found"));
  assert.deepEqual([run("true").status, run("true").stdout], [0, "went-on\n"]);
});

test("CUT-R8: on arm64, the helper is the arm64 build", () => {
  const sums = (letter) => ({ "linux-arm64": letter.repeat(64) });
  const arm = guestBuildScript({ ...reviewInputs, arch: "arm64", node: { ...inputs.node, sha256: sums("a") }, claudeCode: { ...inputs.claudeCode, sha256: sums("b") }, mise: { ...inputs.mise, sha256: sums("c") }, codex: { ...inputs.codex, sha256: sums("d"), helperSha256: sums("8") } });
  assert.match(arm, /codex-code-mode-host-aarch64-unknown-linux-musl\.tar\.gz/);
  assert.ok(arm.includes("8".repeat(64)));
});
