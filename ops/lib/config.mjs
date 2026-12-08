// Factory configuration (HOST-R2, ADR-0002): config/defaults.json merged with config/hosts/<host>.json,
// parsed once into checked values. Keys are documented in config/README.md.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const HOST_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A project's name: also what keeps a project's paths inside their folders (HRLY-R8). */
export const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;
const GITHUB_REPO = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)$/;
const NODE_VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NODE_PLATFORMS = ["linux-x64", "linux-arm64"];
const SAFE_ABSOLUTE_PATH = /^(\/[A-Za-z0-9._-]+)+$/;

const UBUNTU_ARCHES = ["amd64", "arm64"];
const UBUNTU_RELEASE = /^\d{2}\.\d{2}$/;
const UBUNTU_BUILD = /^\d{8}(\.\d+)?$/;
const LIBVIRT_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

// VM-R2: sizes of a project VM, host defaults in `vm`, per project in `projects.<name>.vm`.
const VM_SIZE_KEYS = ["vcpus", "memoryGiB", "diskGiB"];
const VM_SIZE_LIMITS = { vcpus: [1, 64], memoryGiB: [1, 512], diskGiB: [10, 4096] };
const checkVmSizes = (prefix, sizes, required) =>
  isPlainObject(sizes)
    ? [
        ...Object.keys(sizes).filter((key) => !VM_SIZE_KEYS.includes(key)).map((key) => ({ key: `${prefix}.${key}`, reason: "unknown key (see config/README.md)" })),
        ...VM_SIZE_KEYS.filter((key) => required || key in sizes)
          .filter((key) => !Number.isInteger(sizes[key]) || sizes[key] < VM_SIZE_LIMITS[key][0] || sizes[key] > VM_SIZE_LIMITS[key][1])
          .map((key) => ({ key: `${prefix}.${key}`, reason: `must be a whole number from ${VM_SIZE_LIMITS[key][0]} to ${VM_SIZE_LIMITS[key][1]}` })),
      ]
    : [{ key: prefix, reason: "must be an object (see config/README.md)" }];

const KNOWN_KEYS = {
  "": ["paths", "node", "projects", "baseImage", "claudeCode", "ccusage", "chezmoi", "dotfiles", "mise", "codex", "uv", "git", "libvirt", "vm", "prune"],
  paths: ["root"],
  node: ["version", "sha256"],
  baseImage: ["ubuntuRelease", "ubuntuBuild", "sha256"],
  claudeCode: ["version", "sha256"],
  ccusage: ["version"],
  chezmoi: ["version", "sha256"],
  dotfiles: ["source"],
  mise: ["version", "sha256"],
  codex: ["version", "sha256"],
  uv: ["version"],
  git: ["name", "email"],
  libvirt: ["pool"],
  vm: VM_SIZE_KEYS,
  prune: ["baseImages"],
  "prune.baseImages": ["keepNewest", "buildFreeGiB"],
};

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** Deep merge of plain objects: values of `override` win; arrays and scalars are replaced. */
export const mergeConfig = (base, override) =>
  Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(override)])].map((key) => [
      key,
      isPlainObject(base[key]) && isPlainObject(override[key]) ? mergeConfig(base[key], override[key]) : key in override ? override[key] : base[key],
    ]),
  );

/** The host name to use: `--host` when given, otherwise the machine's hostname in lowercase. */
export const hostNameFrom = (hostOption, machineHostname) => (hostOption ?? machineHostname).toLowerCase();

const valueAt = (object, keyPath) => keyPath.split(".").reduce((value, key) => (isPlainObject(value) ? value[key] : undefined), object);

const unknownKeys = (merged) =>
  Object.entries(KNOWN_KEYS).flatMap(([prefix, allowed]) => {
    const section = prefix ? valueAt(merged, prefix) : merged;
    if (!isPlainObject(section)) return [];
    return Object.keys(section)
      .filter((key) => !allowed.includes(key))
      .map((key) => ({ key: prefix ? `${prefix}.${key}` : key, reason: "unknown key (see config/README.md)" }));
  });

/** True for an absolute path of plain segments: no spaces, no `.` or `..`, not `/` alone. */
const isSafeAbsolutePath = (path) =>
  typeof path === "string" && SAFE_ABSOLUTE_PATH.test(path) && !path.split("/").some((segment) => segment === "." || segment === "..");

// HOST-F3: at least two levels (/srv/nbs, not /srv), so a typo can't point at a system folder.
const checkRoot = (root) =>
  isSafeAbsolutePath(root) && root.split("/").length >= 3
    ? []
    : [{ key: "paths.root", reason: "must be an absolute path at least two levels deep, like /srv/nbs (letters, digits, . _ -)" }];

// A map platform → SHA-256, limited to the given platforms.
const checkChecksums = (key, sums, platforms) =>
  isPlainObject(sums)
    ? Object.entries(sums)
        .filter(([platform, sum]) => !platforms.includes(platform) || !SHA256.test(String(sum)))
        .map(([platform]) => ({
          key: `${key}.${platform}`,
          reason: platforms.includes(platform) ? "must be 64 lowercase hex characters" : `unknown platform (${platforms.join(", ")})`,
        }))
    : [{ key, reason: `must map a platform (${platforms.join(", ")}) to its SHA-256` }];

const checkVersion = (key, value, pattern, example) => (pattern.test(String(value)) ? [] : [{ key, reason: `must look like ${example}` }]);

// AGC-D10: the agents' git identity: a plain name (letters, spaces, . ' -) and an email, safe in a gitconfig file.
const GIT_NAME = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,99}$/u;
const GIT_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const checkSection = (merged, name, check) => (isPlainObject(merged[name]) ? check(merged[name]) : [{ key: name, reason: "must be an object (see config/README.md)" }]);

const checkNode = (merged) =>
  checkSection(merged, "node", (node) => [...checkVersion("node.version", node.version, NODE_VERSION, "24.11.1"), ...checkChecksums("node.sha256", node.sha256, NODE_PLATFORMS)]);

// PRN-R1: the keep rules and limits of prune, one section.
const PRUNE_LIMITS = { keepNewest: [1, 100], buildFreeGiB: [1, 10000] };
const checkPrune = (merged) =>
  checkSection(merged, "prune", (prune) =>
    isPlainObject(prune.baseImages)
      ? Object.entries(PRUNE_LIMITS)
          .filter(([key, [low, high]]) => !Number.isInteger(prune.baseImages[key]) || prune.baseImages[key] < low || prune.baseImages[key] > high)
          .map(([key, [low, high]]) => ({ key: `prune.baseImages.${key}`, reason: `must be a whole number from ${low} to ${high}` }))
      : [{ key: "prune.baseImages", reason: "must be an object (see config/README.md)" }],
  );

// IMG-R2: the pinned inputs of the base image.
const checkImageInputs = (merged) => [
  ...checkSection(merged, "baseImage", (image) => [
    ...checkVersion("baseImage.ubuntuRelease", image.ubuntuRelease, UBUNTU_RELEASE, "24.04"),
    ...checkVersion("baseImage.ubuntuBuild", image.ubuntuBuild, UBUNTU_BUILD, "20261017"),
    ...checkChecksums("baseImage.sha256", image.sha256, UBUNTU_ARCHES),
  ]),
  ...checkSection(merged, "claudeCode", (claude) => [
    ...checkVersion("claudeCode.version", claude.version, NODE_VERSION, "2.1.330"),
    ...checkChecksums("claudeCode.sha256", claude.sha256, NODE_PLATFORMS),
  ]),
  ...checkSection(merged, "ccusage", (ccusage) => checkVersion("ccusage.version", ccusage.version, NODE_VERSION, "20.1.2")),
  ...checkSection(merged, "chezmoi", (chezmoi) => [
    ...checkVersion("chezmoi.version", chezmoi.version, NODE_VERSION, "2.74.2"),
    ...checkChecksums("chezmoi.sha256", chezmoi.sha256, UBUNTU_ARCHES),
  ]),
  // IMG-R9: optional; unused since AGC-S3 (the image no longer reads the dotfiles), kept until AGC-Q7.
  ...(merged.dotfiles === undefined
    ? []
    : checkSection(merged, "dotfiles", (dotfiles) => (isSafeAbsolutePath(dotfiles.source) ? [] : [{ key: "dotfiles.source", reason: "must be an absolute path (letters, digits, . _ -)" }]))),
  // AGC-R7, AGC-Q9: the agents' tools the image installs, pinned.
  ...checkSection(merged, "mise", (mise) => [...checkVersion("mise.version", mise.version, NODE_VERSION, "2026.12.5"), ...checkChecksums("mise.sha256", mise.sha256, NODE_PLATFORMS)]),
  ...checkSection(merged, "codex", (codex) => [...checkVersion("codex.version", codex.version, NODE_VERSION, "0.174.0"), ...checkChecksums("codex.sha256", codex.sha256, NODE_PLATFORMS)]),
  ...checkSection(merged, "uv", (uv) => checkVersion("uv.version", uv.version, NODE_VERSION, "0.13.13")),
  // AGC-D10: optional; without it the image commits as the factory's identity.
  ...(merged.git === undefined
    ? []
    : checkSection(merged, "git", (git) => [
        ...(GIT_NAME.test(String(git.name ?? "")) ? [] : [{ key: "git.name", reason: "must be a plain name (letters, spaces, . ' -), e.g. Ada Lovelace" }]),
        ...(GIT_EMAIL.test(String(git.email ?? "")) ? [] : [{ key: "git.email", reason: "must be an email, e.g. 1234+ada@users.noreply.github.com" }]),
      ])),
  ...checkVmSizes("vm", merged.vm, true),
  ...checkSection(merged, "libvirt", (libvirt) => checkVersion("libvirt.pool", libvirt.pool, LIBVIRT_NAME, "default")),
];

const PROJECT_KEYS = ["github", "vm", "testHost"];

const checkProjects = (projects) => {
  if (!isPlainObject(projects)) return [{ key: "projects", reason: "must be an object (may be empty)" }];
  return Object.entries(projects).flatMap(([name, project]) => [
    ...(PROJECT_NAME.test(name) ? [] : [{ key: `projects.${name}`, reason: "name: lowercase letters, digits and dashes, starting with a letter" }]),
    ...(isPlainObject(project) && GITHUB_REPO.test(String(project.github))
      ? []
      : [{ key: `projects.${name}.github`, reason: 'must be "owner/repo"' }]),
    ...(isPlainObject(project) && project.vm !== undefined ? checkVmSizes(`projects.${name}.vm`, project.vm, false) : []),
    // DEV-R1: the test-host profile, off unless set.
    ...(isPlainObject(project) && project.testHost !== undefined && typeof project.testHost !== "boolean"
      ? [{ key: `projects.${name}.testHost`, reason: "must be true or false" }]
      : []),
    ...(isPlainObject(project) ? Object.keys(project).filter((key) => !PROJECT_KEYS.includes(key)) : []).map((key) => ({
      key: `projects.${name}.${key}`,
      reason: "unknown key (see config/README.md)",
    })),
  ]);
};

const toProject = (vmDefaults) => ([name, { github, vm, testHost }]) => {
  const [, owner, repo] = github.match(GITHUB_REPO);
  return { name, owner, repo, vm: { ...vmDefaults, ...vm }, testHost: testHost ?? false };
};

/**
 * Parses the two config files into checked values (pure).
 * @param {{defaults: object, host: object, hostName: string, files: {defaults: string, host: string}}} input
 *   the parsed JSON of both files, the host name and the files' paths (for error messages)
 * @returns {{ok: true, config: {hostName: string, root: string, node: {version: string, sha256: object}, projects: Array<{name, owner, repo, vm: {vcpus, memoryGiB, diskGiB}, testHost: boolean}>}}
 *   | {ok: false, errors: Array<{file: string, key: string, reason: string}>}}
 */
export const parseConfig = ({ defaults, host, hostName, files }) => {
  const fileOf = (key) => (valueAt(host, key) !== undefined ? files.host : files.defaults);
  const notObjects = [
    ...(isPlainObject(defaults) ? [] : [{ file: files.defaults, key: "(file)", reason: "must contain a JSON object" }]),
    ...(isPlainObject(host) ? [] : [{ file: files.host, key: "(file)", reason: "must contain a JSON object" }]),
  ];
  if (notObjects.length) return { ok: false, errors: notObjects };
  const merged = mergeConfig(defaults, host);
  const errors = [
    ...(HOST_NAME.test(hostName) ? [] : [{ file: files.host, key: "(host name)", reason: "lowercase letters, digits and dashes" }]),
    ...unknownKeys(merged),
    ...checkRoot(valueAt(merged, "paths.root")),
    ...checkNode(merged),
    ...checkImageInputs(merged),
    ...checkPrune(merged),
    ...checkProjects(merged.projects ?? {}),
  ].map((error) => ({ file: error.file ?? fileOf(error.key), ...error }));
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      hostName,
      root: merged.paths.root,
      node: { version: merged.node.version, sha256: merged.node.sha256 },
      baseImage: { ubuntuRelease: merged.baseImage.ubuntuRelease, ubuntuBuild: merged.baseImage.ubuntuBuild, sha256: merged.baseImage.sha256 },
      claudeCode: { version: merged.claudeCode.version, sha256: merged.claudeCode.sha256 },
      ccusage: { version: merged.ccusage.version },
      chezmoi: { version: merged.chezmoi.version, sha256: merged.chezmoi.sha256 },
      dotfilesSource: merged.dotfiles?.source ?? null,
      mise: { version: merged.mise.version, sha256: merged.mise.sha256 },
      codex: { version: merged.codex.version, sha256: merged.codex.sha256 },
      uv: { version: merged.uv.version },
      gitIdentity: merged.git ? { name: merged.git.name, email: merged.git.email } : null,
      libvirtPool: merged.libvirt.pool,
      vm: merged.vm,
      prune: { baseImages: { keepNewest: merged.prune.baseImages.keepNewest, buildFreeGiB: merged.prune.baseImages.buildFreeGiB } },
      projects: Object.entries(merged.projects ?? {}).map(toProject(merged.vm)),
    },
  };
};

const readJson = (file) => {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    const reason = error.code === "ENOENT" ? "file not found" : error instanceof SyntaxError ? `invalid JSON: ${error.message}` : error.message;
    return { ok: false, errors: [{ file, key: "(file)", reason }] };
  }
};

/**
 * Reads and parses the configuration of one host.
 * @param {string} configDir the repo's config/ folder
 * @param {string} hostName already lowercased (see hostNameFrom)
 */
export const loadConfig = (configDir, hostName) => {
  const files = { defaults: join(configDir, "defaults.json"), host: join(configDir, "hosts", `${hostName}.json`) };
  if (!HOST_NAME.test(hostName)) return { ok: false, errors: [{ file: files.host, key: "(host name)", reason: "lowercase letters, digits and dashes" }] };
  const defaults = readJson(files.defaults);
  const host = readJson(files.host);
  const readErrors = [...(defaults.ok ? [] : defaults.errors), ...(host.ok ? [] : host.errors)];
  if (readErrors.length) return { ok: false, errors: readErrors };
  return parseConfig({ defaults: defaults.value, host: host.value, hostName, files });
};

/** One line per config error, for the console. */
export const formatConfigErrors = (errors) => errors.map(({ file, key, reason }) => `${file}: ${key}: ${reason}`).join("\n");
