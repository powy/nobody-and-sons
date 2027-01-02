import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostNameFrom, loadConfig, mergeConfig, parseConfig } from "./config.mjs";

const files = { defaults: "config/defaults.json", host: "config/hosts/box.json" };
const defaults = {
  paths: { root: "/srv/nbs" },
  node: { version: "24.11.1", sha256: { "linux-x64": "a".repeat(64) } },
  baseImage: { ubuntuRelease: "24.04", ubuntuBuild: "20261017", sha256: { amd64: "c".repeat(64) } },
  claudeCode: { version: "2.1.330", sha256: { "linux-x64": "d".repeat(64) } },
  ccusage: { version: "20.1.2" },
  mise: { version: "2026.12.5", sha256: { "linux-x64": "f".repeat(64) } },
  codex: { version: "0.174.0", sha256: { "linux-x64": "1".repeat(64) } },
  uv: { version: "0.13.13" },
  libvirt: { pool: "default" },
  vm: { vcpus: 4, memoryGiB: 4, diskGiB: 40 },
  prune: { baseImages: { keepNewest: 1, buildFreeGiB: 14 }, uiRuns: { keepNewest: 200, keepDays: 30 }, removedVms: { mode: "report" } },
  projects: {},
};
const parse = (host, overrides = {}) => parseConfig({ defaults, host, hostName: "box", files, ...overrides });

test("HOST-R2: the host file overrides the defaults, key by key", () => {
  const result = parse({ paths: { root: "/data/nbs" } });
  assert.equal(result.ok, true);
  assert.equal(result.config.root, "/data/nbs");
  assert.equal(result.config.node.version, "24.11.1");
});

test("HOST-R2: an empty host file keeps every default", () => {
  const result = parse({});
  assert.deepEqual(result, {
    ok: true,
    config: {
      hostName: "box",
      root: "/srv/nbs",
      node: { version: "24.11.1", sha256: { "linux-x64": "a".repeat(64) } },
      baseImage: { ubuntuRelease: "24.04", ubuntuBuild: "20261017", sha256: { amd64: "c".repeat(64) } },
      claudeCode: { version: "2.1.330", sha256: { "linux-x64": "d".repeat(64) } },
      ccusage: { version: "20.1.2" },
      mise: { version: "2026.12.5", sha256: { "linux-x64": "f".repeat(64) } },
      codex: { version: "0.174.0", sha256: { "linux-x64": "1".repeat(64) } },
      uv: { version: "0.13.13" },
      gitIdentity: null,
      libvirtPool: "default",
      vm: { vcpus: 4, memoryGiB: 4, diskGiB: 40 },
      generalReview: false,
      follow: { sendResolutions: true },
      prune: { baseImages: { keepNewest: 1, buildFreeGiB: 14 }, uiRuns: { keepNewest: 200, keepDays: 30 }, removedVms: { mode: "report" } },
      projects: [],
    },
  });
});

test("HOST-R2: host name is --host when given, else the hostname in lowercase", () => {
  assert.equal(hostNameFrom(undefined, "XTortank"), "xtortank");
  assert.equal(hostNameFrom("Other", "XTortank"), "other");
});

test("HOST-R2: an invalid value names the file, the key and the reason", () => {
  const result = parse({ paths: { root: "relative/path" } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [{ file: files.host, key: "paths.root", reason: result.errors[0].reason }]);
  assert.match(result.errors[0].reason, /absolute/);
});

test("HOST-R2: an error in the defaults names the defaults file", () => {
  const result = parseConfig({ defaults: { ...defaults, node: { version: "24", sha256: {} } }, host: {}, hostName: "box", files });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map((error) => [error.file, error.key]), [[files.defaults, "node.version"]]);
});

test("HOST-R2: unknown keys are refused (typos would otherwise be silently ignored)", () => {
  const result = parse({ path: { root: "/x" } });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].key, "path");
});

test("HOST-R2: / and paths with spaces or .. segments are refused as root", () => {
  for (const root of ["/", "/srv/my nbs", "/srv/../etc", ""]) {
    const result = parse({ paths: { root } });
    assert.equal(result.ok, false, root);
  }
});

test("HOST-R2: a file that is not a JSON object is refused", () => {
  const result = parse([]);
  assert.deepEqual(result.errors, [{ file: files.host, key: "(file)", reason: "must contain a JSON object" }]);
});

test("HOST-R7: projects are parsed with their GitHub owner and repo", () => {
  const result = parse({ projects: { shop: { github: "someone/shop-app" } } });
  assert.deepEqual(result.config.projects, [{ name: "shop", owner: "someone", repo: "shop-app", vm: { vcpus: 4, memoryGiB: 4, diskGiB: 40 }, testHost: false }]);
});

test("HOST-R7: a project name must be lowercase letters, digits and dashes, starting with a letter", () => {
  for (const name of ["Shop", "1shop", "shop_app", "../etc"]) {
    const result = parse({ projects: { [name]: { github: "someone/shop" } } });
    assert.equal(result.ok, false, name);
    assert.equal(result.errors[0].key, `projects.${name}`);
  }
});

test("HOST-R7: a project needs github as owner/repo", () => {
  for (const github of [undefined, "shop", "someone/shop/extra", "-x/shop"]) {
    const result = parse({ projects: { shop: { github } } });
    assert.equal(result.ok, false, String(github));
    assert.equal(result.errors[0].key, "projects.shop.github");
  }
});

test("mergeConfig does not change its inputs", () => {
  const base = { a: { b: 1 } };
  const merged = mergeConfig(base, { a: { c: 2 } });
  assert.deepEqual(base, { a: { b: 1 } });
  assert.deepEqual(merged, { a: { b: 1, c: 2 } });
});

test("HOST-R2: a missing host file or invalid JSON names the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "nbs-config-"));
  try {
    mkdirSync(join(dir, "hosts"));
    writeFileSync(join(dir, "defaults.json"), JSON.stringify(defaults));
    assert.deepEqual(loadConfig(dir, "box").errors, [{ file: join(dir, "hosts", "box.json"), key: "(file)", reason: "file not found" }]);
    writeFileSync(join(dir, "hosts", "box.json"), "{ nope");
    assert.match(loadConfig(dir, "box").errors[0].reason, /^invalid JSON/);
    writeFileSync(join(dir, "hosts", "box.json"), "{}");
    assert.equal(loadConfig(dir, "box").ok, true);
    assert.equal(loadConfig(dir, "../box").ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HOST-R2: the repo's own config files parse", () => {
  const read = (path) => JSON.parse(readFileSync(new URL(`../../config/${path}`, import.meta.url), "utf8"));
  const result = parseConfig({ defaults: read("defaults.json"), host: read("hosts/nbs-nobody-and-sons.json"), hostName: "nbs-nobody-and-sons", files });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.config.root, "/srv/nbs");
});

test("HOST-F3: a root folder one level deep is refused (a typo could name a system folder)", () => {
  for (const root of ["/srv", "/home"]) assert.equal(parse({ paths: { root } }).ok, false, root);
});

test("HOST-R2: an unknown platform in node.sha256 is refused", () => {
  const result = parse({ node: { sha256: { "linux-x86": "b".repeat(64) } } });
  assert.deepEqual(result.errors.map((error) => error.key), ["node.sha256.linux-x86"]);
});

test("IMG-R2: the host file can choose the libvirt pool", () => {
  assert.equal(parse({ libvirt: { pool: "scald" } }).config.libvirtPool, "scald");
});

test("IMG-R2: pinned image inputs are checked", () => {
  const result = parse({ baseImage: { ubuntuBuild: "latest" }, claudeCode: { sha256: { "linux-x64": "nope" } }, ccusage: { version: "^20" } });
  assert.deepEqual(result.errors.map((error) => error.key), ["baseImage.ubuntuBuild", "claudeCode.sha256.linux-x64", "ccusage.version"]);
});

test("IMG-R2: a missing section is reported", () => {
  const { libvirt: _libvirt, ...withoutLibvirt } = defaults;
  const result = parseConfig({ defaults: withoutLibvirt, host: {}, hostName: "box", files });
  assert.deepEqual(result.errors.map((error) => error.key), ["libvirt"]);
});

test("AGC-Q7: the removed chezmoi and dotfiles keys are refused, in a host file or the defaults, saying to delete them", () => {
  const result = parse({ dotfiles: { source: "/home/me/dotfiles" }, chezmoi: { version: "2.74.2", sha256: { amd64: "e".repeat(64) } } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map((error) => error.key).sort(), ["chezmoi", "dotfiles"]);
  for (const error of result.errors) assert.match(error.reason, /removed.*AGC-Q7.*delete/i, error.key);
  const inDefaults = parseConfig({ defaults: { ...defaults, chezmoi: { version: "2.74.2", sha256: {} } }, host: {}, hostName: "box", files });
  assert.deepEqual(inDefaults.errors.map((error) => error.key), ["chezmoi"]);
});

test("AGC-Q7: the parsed config carries no chezmoi or dotfiles value", () => {
  const { config } = parse({});
  assert.equal("chezmoi" in config, false);
  assert.equal("dotfilesSource" in config, false);
});

test("AGC-Q7: the repo's defaults and host files carry no removed key", () => {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const read = (path) => JSON.parse(readFileSync(join(repo, path), "utf8"));
  const hosts = readdirSync(join(repo, "config", "hosts")).filter((name) => name.endsWith(".json")).map((name) => `config/hosts/${name}`);
  assert.ok(hosts.length > 0);
  for (const path of ["config/defaults.json", ...hosts]) {
    const keys = Object.keys(read(path));
    assert.ok(!keys.includes("chezmoi") && !keys.includes("dotfiles"), path);
  }
});

test("VM-R2: a project's VM sizes override the host defaults key by key", () => {
  const result = parse({ vm: { vcpus: 2 }, projects: { shop: { github: "someone/shop", vm: { memoryGiB: 6 } } } });
  assert.deepEqual(result.config.projects[0].vm, { vcpus: 2, memoryGiB: 6, diskGiB: 40 });
});

test("DEV-R1: testHost turns the profile on for one project, off by default", () => {
  const result = parse({ projects: { factory: { github: "someone/factory", testHost: true }, shop: { github: "someone/shop" } } });
  assert.deepEqual(result.config.projects.map((project) => [project.name, project.testHost]), [["factory", true], ["shop", false]]);
});

test("DEV-R1: testHost must be true or false", () => {
  const result = parse({ projects: { shop: { github: "someone/shop", testHost: "yes" } } });
  assert.deepEqual(result.errors.map((error) => [error.key, error.reason]), [["projects.shop.testHost", "must be true or false"]]);
});

test("DEV-R5: the host copy's config parses: pool default, small VMs, one placeholder project, no test host in it", () => {
  const result = loadConfig(fileURLToPath(new URL("../../config/", import.meta.url)), "nbs-nobody-and-sons");
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.config.libvirtPool, "default");
  assert.equal(result.config.root, "/srv/nbs");
  assert.deepEqual(result.config.vm, { vcpus: 2, memoryGiB: 2, diskGiB: 20 });
  assert.equal(result.config.projects.length, 1);
  assert.equal(result.config.projects[0].testHost, false);
  // GitHub refuses two dashes in a row in an account name: nobody can ever own the placeholder repo.
  assert.match(result.config.projects[0].owner, /--/);
});

test("VM-R2: VM sizes are whole numbers in range, with known keys only", () => {
  const result = parse({ vm: { vcpus: 0 }, projects: { shop: { github: "someone/shop", vm: { memoryGiB: 2.5, cores: 2 } } } });
  assert.deepEqual(result.errors.map((error) => error.key), ["vm.vcpus", "projects.shop.vm.cores", "projects.shop.vm.memoryGiB"]);
});

test("PRN-R1: the keep rules and limits are one config section, overridden key by key", () => {
  assert.deepEqual(parse({ prune: { baseImages: { keepNewest: 3 } } }).config.prune, { baseImages: { keepNewest: 3, buildFreeGiB: 14 }, uiRuns: { keepNewest: 200, keepDays: 30 }, removedVms: { mode: "report" } });
  assert.deepEqual(parse({ prune: { uiRuns: { keepDays: 7 } } }).config.prune.uiRuns, { keepNewest: 200, keepDays: 7 }, "PRN-R1, S2: the run logs' rule");
});

test("PRN-R1: a keep count below 1, a limit that is not a whole number, or an unknown prune key is refused", () => {
  assert.deepEqual(parse({ prune: { baseImages: { keepNewest: 0 } } }).errors.map((error) => error.key), ["prune.baseImages.keepNewest"]);
  assert.deepEqual(parse({ prune: { baseImages: { buildFreeGiB: 2.5 } } }).errors.map((error) => error.key), ["prune.baseImages.buildFreeGiB"]);
  assert.deepEqual(parse({ prune: { baseImages: { keepOldest: 1 } } }).errors.map((error) => error.key), ["prune.baseImages.keepOldest"]);
  assert.deepEqual(parse({ prune: { everything: true } }).errors.map((error) => error.key), ["prune.everything"]);
});

test("PRN-R1, S2: the run logs' keep count and age are whole numbers from 1; unknown keys refused", () => {
  assert.deepEqual(parse({ prune: { uiRuns: { keepNewest: 0 } } }).errors.map((error) => error.key), ["prune.uiRuns.keepNewest"]);
  assert.deepEqual(parse({ prune: { uiRuns: { keepDays: 1.5 } } }).errors.map((error) => error.key), ["prune.uiRuns.keepDays"]);
  assert.deepEqual(parse({ prune: { uiRuns: { keepWeeks: 1 } } }).errors.map((error) => error.key), ["prune.uiRuns.keepWeeks"]);
});

test("PRN-R1: the shipped defaults keep one image beyond those in use and ask 14 GiB for a build; run logs: 200 newest or 30 days (PRN-Q3); removed VMs: report", () => {
  const shipped = JSON.parse(readFileSync(new URL("../../config/defaults.json", import.meta.url), "utf8"));
  assert.deepEqual(shipped.prune, { baseImages: { keepNewest: 1, buildFreeGiB: 14 }, uiRuns: { keepNewest: 200, keepDays: 30 }, removedVms: { mode: "report" } });
});

test("LAY-R7, LAY-Q1: layout is optional; unset, the parsed config has no layout (the old layout); \"split\" is the one value", () => {
  assert.equal("layout" in parse({}).config, false);
  assert.equal(parse({ layout: "split" }).config.layout, "split");
  for (const layout of ["workspaces", "", null, 1, "Split"]) assert.deepEqual(parse({ layout }).errors.map((error) => error.key), ["layout"], String(layout));
});

test("LAY-R1: with layout split, paths.root defaults to /srv/nobody-and-sons; a host file's paths.root wins; the old layout keeps the defaults' root", () => {
  assert.equal(parse({ layout: "split" }).config.root, "/srv/nobody-and-sons");
  assert.equal(parse({ layout: "split", paths: { root: "/scald/nobody-and-sons" } }).config.root, "/scald/nobody-and-sons");
  assert.equal(parse({}).config.root, defaults.paths.root, "a host relying on the default doesn't move by surprise");
});

test("LAY-R1: with layout split, the root is checked like paths.root, and no folder name may start with a dot (the gate refuses such a mailbox)", () => {
  for (const root of ["/srv", "relative/path", "/home/me/../etc", "/home/me/a b", "/home/me/.nbs", "/home/.me/work"]) {
    const result = parse({ layout: "split", paths: { root } });
    assert.equal(result.ok, false, root);
    assert.deepEqual(result.errors.map((error) => error.key), ["paths.root"], root);
  }
  assert.match(parse({ layout: "split", paths: { root: "/home/me/.nbs" } }).errors[0].reason, /dot/);
});

test("LAY-R1 (review of LAY-S1): with layout split, a paths.root that is set but not a path is refused, never replaced by the default", () => {
  for (const paths of [{ root: null }, { root: 1 }, "x", null]) {
    const result = parse({ layout: "split", paths });
    assert.equal(result.ok, false, JSON.stringify(paths));
    assert.ok(result.errors.some((error) => /^paths/.test(error.key)), JSON.stringify(paths));
  }
});

test("LAY-R3 (review of LAY-S1): with layout split, a root that is factory's home, under it or above it is refused (factory would own a parent of the user's folders)", () => {
  for (const root of ["/var/lib", "/var/lib/factory", "/var/lib/factory/nbs"]) {
    const result = parse({ layout: "split", paths: { root } });
    assert.deepEqual(result.errors.map((error) => error.key), ["paths.root"], root);
    assert.match(result.errors[0].reason, /factory's home/, root);
  }
  assert.equal(parse({ layout: "split", paths: { root: "/var/lib/factory-other" } }).ok, true, "a name that only starts like it");
});

test("LAY-D4: with layout split, a project named state or worktrees is refused (its folder would be the factory's state, or its checkout its worktrees/); the old layout keeps them", () => {
  for (const name of ["state", "worktrees"]) {
    const result = parse({ layout: "split", projects: { [name]: { github: "someone/app" } } });
    assert.deepEqual(result.errors.map((error) => error.key), [`projects.${name}`], name);
    assert.match(result.errors[0].reason, /split layout/, name);
    assert.equal(parse({ projects: { [name]: { github: "someone/app" } } }).ok, true, `${name}: old layout`);
  }
});

test("LAY-R7: layout in the defaults is refused (each host moves on its own)", () => {
  const result = parse({}, { defaults: { ...defaults, layout: "split" } });
  assert.deepEqual(result.errors.map((error) => [error.file, error.key]), [[files.defaults, "layout"]]);
});

test("LAY-R1, LAY-D3: workspaces.root is removed: a file still carrying it is refused, with what to use instead", () => {
  for (const workspaces of [{ root: "/home/me/work" }, {}]) {
    const result = parse({ workspaces });
    assert.deepEqual(result.errors.map((error) => error.key), ["workspaces"]);
    assert.match(result.errors[0].reason, /removed.*layout.*split/);
  }
});

test("WS-D13 (by: user, 2026-12-08): with layout split, the pool is the instance's, nbs, unless the host file names one", () => {
  assert.equal(parse({ layout: "split" }).config.libvirtPool, "nbs");
  assert.equal(parse({ layout: "split", libvirt: { pool: "scald" } }).config.libvirtPool, "scald");
  assert.equal(parse({ layout: "split", libvirt: { pool: "default" } }).config.libvirtPool, "default", "a host naming the defaults' pool keeps it");
  assert.equal(parse({}).config.libvirtPool, "default", "without the setting, as before (the defaults' pool)");
});

test("WS-D13 (review): libvirt.pool must be a name (a string): null or a number is refused, never read as the default", () => {
  assert.deepEqual(parse({ layout: "split", libvirt: { pool: null } }).errors.map((error) => error.key), ["libvirt.pool"]);
  assert.deepEqual(parse({ libvirt: { pool: 0 } }).errors.map((error) => error.key), ["libvirt.pool"]);
});

test("PRN-R1, PRN-S3: prune.removedVms.mode is report, the only value: prune never deletes a VM disk (PRN-Q1, PRN-R11)", () => {
  assert.deepEqual(parse({ prune: { removedVms: { mode: "report" } } }).config.prune.removedVms, { mode: "report" });
  for (const mode of ["delete", "", 1]) assert.deepEqual(parse({ prune: { removedVms: { mode } } }).errors.map((error) => error.key), ["prune.removedVms.mode"], String(mode));
  assert.deepEqual(parse({ prune: { removedVms: { graceDays: 30 } } }).errors.map((error) => error.key), ["prune.removedVms.graceDays"]);
});

// --- AGC-S3, AGC-Q9 ---

test("AGC-Q9: mise and Codex are pinned by version and checksum per platform, uv by version", () => {
  const result = parse({ mise: { version: "latest", sha256: { amd64: "f".repeat(64) } }, codex: { version: "0.174", sha256: { "linux-x64": "nope" } }, uv: { version: "" } });
  assert.deepEqual(result.errors.map((error) => error.key).sort(), ["codex.sha256.linux-x64", "codex.version", "mise.sha256.amd64", "mise.version", "uv.version"]);
});

test("AGC-Q9: a missing mise, codex or uv section is reported", () => {
  for (const key of ["mise", "codex", "uv"]) {
    const { [key]: _gone, ...without } = defaults;
    assert.deepEqual(parseConfig({ defaults: without, host: {}, hostName: "box", files }).errors.map((error) => error.key), [key], key);
  }
});

test("AGC-Q9: the shipped defaults pin mise, Codex and uv", async () => {
  const shipped = JSON.parse(readFileSync(fileURLToPath(new URL("../../config/defaults.json", import.meta.url)), "utf8"));
  assert.equal(shipped.mise.version, "2026.12.5");
  assert.equal(shipped.codex.version, "0.174.0");
  assert.equal(shipped.uv.version, "0.13.13");
  for (const platform of ["linux-x64", "linux-arm64"]) {
    assert.match(shipped.mise.sha256[platform], /^[0-9a-f]{64}$/, `mise ${platform}`);
    assert.match(shipped.codex.sha256[platform], /^[0-9a-f]{64}$/, `codex ${platform}`);
  }
});

test("AGC-D10: the agents' git identity is optional; when set, a plain name and an email", () => {
  assert.deepEqual(parse({ git: { name: "Ada O'Lovelace", email: "ada@users.noreply.github.com" } }).config.gitIdentity, { name: "Ada O'Lovelace", email: "ada@users.noreply.github.com" });
  assert.deepEqual(parse({ git: { name: "Ada\nEvil", email: "not an email" } }).errors.map((error) => error.key).sort(), ["git.email", "git.name"]);
  assert.deepEqual(parse({ git: { name: "Ada" } }).errors.map((error) => error.key), ["git.email"]);
});

// --- CUT-R8: vm.generalReview (docs/specs/CUT-cut-and-review-once.md) ---

test("CUT-R8: vm.generalReview is off unless the host turns it on, and is no VM size", () => {
  const projects = { shop: { github: "someone/shop", vm: { memoryGiB: 6 } } };
  const on = parse({ vm: { generalReview: true }, projects });
  assert.equal(on.config.generalReview, true);
  assert.deepEqual(on.config.vm, { vcpus: 4, memoryGiB: 4, diskGiB: 40 });
  assert.deepEqual(on.config.projects[0].vm, { vcpus: 4, memoryGiB: 6, diskGiB: 40 });
  assert.equal(parse({ vm: { generalReview: false } }).config.generalReview, false);
  const shipped = JSON.parse(readFileSync(fileURLToPath(new URL("../../config/defaults.json", import.meta.url)), "utf8"));
  assert.equal(shipped.vm.generalReview, false);
});

test("CUT-R8: vm.generalReview must be true or false, and is refused in a project's vm: one image serves every project", () => {
  for (const generalReview of ["yes", 1, null]) {
    assert.deepEqual(parse({ vm: { generalReview } }).errors.map((error) => [error.key, error.reason]), [["vm.generalReview", "must be true or false"]], String(generalReview));
  }
  const inProject = parse({ projects: { shop: { github: "someone/shop", vm: { generalReview: true } } } });
  assert.deepEqual(inProject.errors.map((error) => error.key), ["projects.shop.vm.generalReview"]);
  assert.match(inProject.errors[0].reason, /set it in vm: one image serves every project of a host/);
});

test("CUT-R8: codex.helperSha256 is optional, a checksum per platform, and shipped for both", () => {
  const helperSha256 = { "linux-x64": "9".repeat(64) };
  assert.deepEqual(parse({ codex: { helperSha256 } }).config.codex, { version: "0.174.0", sha256: { "linux-x64": "1".repeat(64) }, helperSha256 });
  assert.deepEqual(parse({ codex: { helperSha256: { "linux-x64": "nope" } } }).errors.map((error) => error.key), ["codex.helperSha256.linux-x64"]);
  const shipped = JSON.parse(readFileSync(fileURLToPath(new URL("../../config/defaults.json", import.meta.url)), "utf8"));
  assert.deepEqual(Object.keys(shipped.codex.helperSha256), ["linux-x64", "linux-arm64"]);
});

// --- FLW-D15: follow.sendResolutions (docs/specs/FLW-follow-main-and-corrections.md) ---

test("FLW-D15: follow.sendResolutions is on unless the host turns it off, and is shipped on", () => {
  assert.deepEqual(parse({}).config.follow, { sendResolutions: true });
  assert.deepEqual(parse({ follow: {} }).config.follow, { sendResolutions: true });
  assert.deepEqual(parse({ follow: { sendResolutions: false } }).config.follow, { sendResolutions: false });
  const shipped = JSON.parse(readFileSync(fileURLToPath(new URL("../../config/defaults.json", import.meta.url)), "utf8"));
  assert.deepEqual(shipped.follow, { sendResolutions: true });
});

test("FLW-D15: follow.sendResolutions must be true or false; a typo is refused, never read as on", () => {
  for (const sendResolutions of ["false", 0, null]) {
    assert.deepEqual(parse({ follow: { sendResolutions } }).errors.map((error) => [error.key, error.reason]), [["follow.sendResolutions", "must be true or false"]], String(sendResolutions));
  }
  assert.deepEqual(parse({ follow: { sendResolution: false } }).errors.map((error) => error.key), ["follow.sendResolution"]);
  assert.deepEqual(parse({ follow: false }).errors.map((error) => error.key), ["follow"]);
});

// --- RMT-R2: ui.remote (docs/specs/RMT-remote-interface.md) ---

const remote = { name: "machine.tailnet.ts.net", logins: ["first@example.com", "second@github"] };
const remoteErrors = (value) => parse({ ui: { remote: value } }).errors?.map(({ file, key }) => [file, key]);

test("RMT-R2: ui.remote in the host file gives the tailnet name and the allowed logins, and changes nothing else", () => {
  const { ui, ...rest } = parse({ ui: { remote } }).config ?? {};
  assert.deepEqual(ui, { remote });
  assert.deepEqual(rest, parse({}).config);
});

test("RMT-R2: without ui.remote, the parsed config is the same to the byte as with no ui key at all, and holds no ui", () => {
  const { config } = parse({});
  assert.equal("ui" in config, false);
  assert.equal(JSON.stringify(parse({ ui: {} }).config), JSON.stringify(config));
});

test("RMT-R2: a ui or a ui.remote that is not an object is refused by its key", () => {
  for (const value of [null, true, "machine.tailnet.ts.net", ["machine.tailnet.ts.net"]]) {
    assert.deepEqual(parse({ ui: value }).errors?.map(({ file, key }) => [file, key]), [[files.host, "ui"]], JSON.stringify(value));
    assert.deepEqual(remoteErrors(value), [[files.host, "ui.remote"]], JSON.stringify(value));
  }
});

test("RMT-R2: ui.remote.name must be a full DNS name in lowercase: no address, port, scheme or final dot", () => {
  const label = "a".repeat(63);
  for (const name of ["a.b", "my-machine.tail1234.ts.net", "1box.tail1234.ts.net", `${label}.ts.net`, `${label}.${label}.${label}.${"a".repeat(61)}`]) {
    assert.equal(parse({ ui: { remote: { ...remote, name } } }).config?.ui.remote.name, name);
  }
  const wrong = [
    undefined, null, 7, "", ["machine.tailnet.ts.net"], "machine", "Machine.tailnet.ts.net", "machine.tailnet.ts.net.", ".tailnet.ts.net", "machine..ts.net",
    "-machine.ts.net", "machine-.ts.net", "my_machine.ts.net", "my machine.ts.net", "machine.tailnet.ts.net\n", "machine.tailnet.ts.net:443",
    "https://machine.tailnet.ts.net", "machine.tailnet.ts.net/", "*.tailnet.ts.net", "127.8.7.38", "a".repeat(64) + ".ts.net", `${label}.${label}.${label}.${"a".repeat(62)}`,
  ];
  for (const name of wrong) assert.deepEqual(remoteErrors({ ...remote, name }), [[files.host, "ui.remote.name"]], JSON.stringify(name));
});

test("RMT-R2: ui.remote.logins must be a non-empty list of Tailscale logins: one wrong login refuses the list", () => {
  const accepted = [
    "first.last@example.com", "first_last+tag@mail.example.com", "first-last1@github", "First@example.com",
    "first!#$%&'+/=?^_`{|}~-last@example.com", "first@Example.com", "first@my-mail.example.com",
  ];
  for (const login of accepted) {
    assert.deepEqual(parse({ ui: { remote: { ...remote, logins: [login] } } }).config?.ui.remote.logins, [login], login);
  }
  const wrong = [
    undefined, null, "first@example.com", {}, [], [""], [null], [7], [["first@example.com"]], ["first"], ["@example.com"], ["first@"], ["*@example.com"],
    ["first@example.com "], ["first@example.com\n"], ["first@example.com,second@github"], ["first@second@example.com"], ["first@example.com", "second"],
    ["prénom@example.com"], ["first@exämple.com"], ["first last@example.com"], ["first*@example.com"], ["first@*"],
    ["first@example.com."], ["first@."], ["first@.example.com"], ["first@example..com"], ["first@-example.com"], ["first@example-.com"],
    ...[...`"(),:;<>[\\]\t\u007f`].map((character) => [`first${character}last@example.com`]),
  ];
  for (const logins of wrong) assert.deepEqual(remoteErrors({ ...remote, logins }), [[files.host, "ui.remote.logins"]], JSON.stringify(logins));
});

test("RMT-R2: an unknown key in ui or ui.remote is refused, and every wrong key of ui.remote is named at once", () => {
  assert.deepEqual(parse({ ui: { remotes: remote } }).errors?.map(({ file, key }) => [file, key]), [[files.host, "ui.remotes"]]);
  assert.deepEqual(remoteErrors({ ...remote, login: "first@example.com" }), [[files.host, "ui.remote.login"]]);
  assert.deepEqual(remoteErrors({}), [[files.host, "ui.remote.name"], [files.host, "ui.remote.logins"]]);
});

test("RMT-R2: ui.remote in the defaults is refused, whatever the host file says: remote access is one host's choice", () => {
  for (const value of [remote, null, {}]) {
    for (const host of [{}, { ui: { remote } }]) {
      const { ok, errors } = parseConfig({ defaults: { ...defaults, ui: { remote: value } }, host, hostName: "box", files });
      assert.equal(ok, false);
      assert.deepEqual(errors.map(({ file, key }) => [file, key]), [[files.defaults, "ui.remote"]]);
      assert.match(errors[0].reason, /host file/);
    }
  }
});

test("RMT-R2: the shipped defaults have no ui key", () => {
  const shipped = JSON.parse(readFileSync(fileURLToPath(new URL("../../config/defaults.json", import.meta.url)), "utf8"));
  assert.equal("ui" in shipped, false);
});
