import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { FAILURE_MARKER, PACKAGES, SUCCESS_MARKER, buildMetaData, buildUserData, guestBuildScript } from "./base-image-content.mjs";

const inputs = {
  arch: "x64",
  node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "b".repeat(64) } },
  ccusage: { version: "20.1.2" },
};
const script = guestBuildScript(inputs);

test("IMG-R8: the guest script is valid bash", () => {
  execFileSync("bash", ["-n"], { input: script });
});

test("IMG-R5: the guest script stops at the first error and reports on the status disk and the serial console", () => {
  assert.match(script, /^set -euo pipefail$/m);
  assert.match(script, new RegExp(`trap '.*${FAILURE_MARKER}.*poweroff' ERR`));
  assert.match(script, new RegExp(`report "${SUCCESS_MARKER} node=24.23.0 claude-code=2.1.330 ccusage=20.1.2"`));
  assert.match(script, /dd of=\/dev\/disk\/by-id\/virtio-nbs-status conv=notrunc/, "the result is also written on the status disk (IMG-D1)");
  assert.ok(script.lastIndexOf(SUCCESS_MARKER) > script.indexOf("cloud-init clean"), "success is reported after the cleanup");
});

test("IMG-R6: packages, docker group, unattended upgrades without reboot", () => {
  assert.match(script, new RegExp(`apt-get install -y ${PACKAGES.join(" ")}`));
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

test("IMG-R6: ccusage and agent-setup are installed for the agent, never globally", () => {
  assert.match(script, /npm install --no-fund --no-audit --prefix ~\/.local\/share\/nbs\/ccusage ccusage@20\.1\.2/);
  assert.doesNotMatch(script, /npm install (-g|--global)/);
  assert.match(script, /runuser -u agent -- .*install\.mjs --tool claude/);
  assert.match(script, /python3 -m venv ~\/.agent-workflow\/venv/);
});

test("IMG-R7: the identity is cleared and the build files removed", () => {
  for (const step of ["rm -f /etc/ssh/ssh_host_*", "cloud-init clean --logs --machine-id", "rm -rf /opt/nbs/build"]) assert.ok(script.includes(step), step);
});

test("IMG-R7: the user-data creates no user and holds no key or password", () => {
  const userData = buildUserData(script, Buffer.from("archive").toString("base64"));
  assert.match(userData, /^#cloud-config\n/);
  assert.match(userData, /^users: \[\]$/m);
  assert.doesNotMatch(userData, /ssh_authorized_keys|passwd:|chpasswd|password:/);
  assert.ok(userData.includes(Buffer.from(script).toString("base64")), "the script is embedded as written");
  assert.match(userData, /- \[bash, \/opt\/nbs\/build\/build.sh\]/);
});

test("IMG-R8: meta-data names the build instance", () => {
  assert.equal(buildMetaData("20261202T0300Z"), "instance-id: nbs-build-20261202T0300Z\nlocal-hostname: nbs-build\n");
});
