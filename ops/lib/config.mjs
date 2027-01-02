// Factory configuration (HOST-R2, ADR-0002): config/defaults.json merged with config/hosts/<host>.json,
// parsed once into checked values. Keys are documented in config/README.md.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FACTORY_HOME, INSTANCE_POOL, ROOT_EXAMPLE, SPLIT_ROOT_DEFAULT } from "./layout.mjs";

const HOST_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A project's name, and the rule as told to the user (also used by nbs, CMD-R6); also what keeps a project's paths
 * inside their folders (HRLY-R8). */
export const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;
export const PROJECT_NAME_RULE = "lowercase letters, digits and dashes, starting with a letter";
/** GitHub's owner and repo names, as fragments of a regular expression (also used by nbs, CMD-R6). */
export const GITHUB_OWNER_PATTERN = "[A-Za-z0-9][A-Za-z0-9-]*";
export const GITHUB_REPO_PATTERN = "[A-Za-z0-9._-]+";
const GITHUB_REPO = new RegExp(`^(${GITHUB_OWNER_PATTERN})/(${GITHUB_REPO_PATTERN})$`);
const NODE_VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NODE_PLATFORMS = ["linux-x64", "linux-arm64"];
const SAFE_ABSOLUTE_PATH = /^(\/[A-Za-z0-9._-]+)+$/;

const UBUNTU_ARCHES = ["amd64", "arm64"];
const UBUNTU_RELEASE = /^\d{2}\.\d{2}$/;
const UBUNTU_BUILD = /^\d{8}(\.\d+)?$/;
/** A libvirt pool's name as the host file's libvirt.pool takes it (move-vm-files' --from-pool too). */
export const LIBVIRT_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

// VM-R2: sizes of a project VM, host defaults in `vm`, per project in `projects.<name>.vm`.
const VM_SIZE_KEYS = ["vcpus", "memoryGiB", "diskGiB"];
const VM_SIZE_LIMITS = { vcpus: [1, 64], memoryGiB: [1, 512], diskGiB: [10, 4096] };
// CUT-R8: beside the sizes in `vm`, never in a project's: one image serves every project of a host.
const unknownSizeReason = (key) => (key === "generalReview" ? "set it in vm: one image serves every project of a host" : "unknown key (see config/README.md)");
const checkVmSizes = (prefix, sizes, required) =>
  isPlainObject(sizes)
    ? [
        ...Object.keys(sizes).filter((key) => !VM_SIZE_KEYS.includes(key)).map((key) => ({ key: `${prefix}.${key}`, reason: unknownSizeReason(key) })),
        ...VM_SIZE_KEYS.filter((key) => required || key in sizes)
          .filter((key) => !Number.isInteger(sizes[key]) || sizes[key] < VM_SIZE_LIMITS[key][0] || sizes[key] > VM_SIZE_LIMITS[key][1])
          .map((key) => ({ key: `${prefix}.${key}`, reason: `must be a whole number from ${VM_SIZE_LIMITS[key][0]} to ${VM_SIZE_LIMITS[key][1]}` })),
      ]
    : [{ key: prefix, reason: "must be an object (see config/README.md)" }];

const KNOWN_KEYS = {
  "": ["paths", "layout", "node", "projects", "baseImage", "claudeCode", "ccusage", "mise", "codex", "uv", "git", "libvirt", "vm", "prune", "follow", "ui"],
  paths: ["root"],
  node: ["version", "sha256"],
  baseImage: ["ubuntuRelease", "ubuntuBuild", "sha256"],
  claudeCode: ["version", "sha256"],
  ccusage: ["version"],
  mise: ["version", "sha256"],
  codex: ["version", "sha256", "helperSha256"],
  uv: ["version"],
  git: ["name", "email"],
  libvirt: ["pool"],
  vm: [...VM_SIZE_KEYS, "generalReview"],
  prune: ["baseImages", "uiRuns", "removedVms"],
  "prune.baseImages": ["keepNewest", "buildFreeGiB"],
  "prune.uiRuns": ["keepNewest", "keepDays"],
  "prune.removedVms": ["mode"],
  follow: ["sendResolutions"],
  ui: ["remote"],
  "ui.remote": ["name", "logins"],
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

// Removed top-level keys: a file still carrying one is refused with what to do, not a bare "unknown key".
// AGC-Q7 (user, 2026-12-09): the image stopped reading the dotfiles (AGC-S3).
// LAY-D3 (ADR-0023): the WS target layout is gone; a file still naming it is told what replaces it.
const DOTFILES_REMOVED = "removed (AGC-Q7: the image no longer uses the dotfiles): delete this key";
const WORKSPACES_REMOVED = `removed (LAY-D3, ADR-0023): delete it; the host stays on the old layout until the move (LAY-S5) brings it to layout: "split" (paths.root its one root, default ${SPLIT_ROOT_DEFAULT})`;
const REMOVED_KEYS = { chezmoi: DOTFILES_REMOVED, dotfiles: DOTFILES_REMOVED, workspaces: WORKSPACES_REMOVED };

const valueAt = (object, keyPath) => keyPath.split(".").reduce((value, key) => (isPlainObject(value) ? value[key] : undefined), object);

const unknownKeys = (merged) =>
  Object.entries(KNOWN_KEYS).flatMap(([prefix, allowed]) => {
    const section = prefix ? valueAt(merged, prefix) : merged;
    if (!isPlainObject(section)) return [];
    return Object.keys(section)
      .filter((key) => !allowed.includes(key))
      .map((key) => ({ key: prefix ? `${prefix}.${key}` : key, reason: (!prefix && Object.hasOwn(REMOVED_KEYS, key) && REMOVED_KEYS[key]) || "unknown key (see config/README.md)" }));
  });

/** True for an absolute path of plain segments: no spaces, no `.` or `..`, not `/` alone. */
const isSafeAbsolutePath = (path) =>
  typeof path === "string" && SAFE_ABSOLUTE_PATH.test(path) && !path.split("/").some((segment) => segment === "." || segment === "..");

// HOST-F3: at least two levels (like ROOT_EXAMPLE, not /srv), so a typo can't point at a system folder.
const checkRoot = (root, key = "paths.root", example = ROOT_EXAMPLE) =>
  isSafeAbsolutePath(root) && root.split("/").length >= 3
    ? []
    : [{ key, reason: `must be an absolute path at least two levels deep, like ${example} (letters, digits, . _ -)` }];

// LAY-R7, LAY-Q1: optional, in the host file only (in the defaults it would move every host at once); "split" only.
const checkLayout = (layout) => (layout === undefined || layout === "split" ? [] : [{ key: "layout", reason: 'must be "split" (or absent: the old layout)' }]);

// LAY-R1: with the split layout, the root holds the mailboxes: WS-R7's rule, no folder name starting with a dot (the
// gate allows only a mailbox of plain folder names).
// LAY-R3 (review of LAY-S1): never factory's home, under it or above it: factory would own a parent of the user's folders.
const checkSplitRoot = (root) => {
  const errors = checkRoot(root, "paths.root", SPLIT_ROOT_DEFAULT);
  if (errors.length) return errors;
  if (root.split("/").some((segment) => segment.startsWith("."))) return [{ key: "paths.root", reason: "no folder name may start with a dot (the gate refuses such a mailbox path)" }];
  const within = (inner, outer) => inner === outer || inner.startsWith(`${outer}/`);
  if (within(root, FACTORY_HOME) || within(FACTORY_HOME, root)) return [{ key: "paths.root", reason: `must not be factory's home (${FACTORY_HOME}), under it or above it` }];
  return [];
};

// LAY-D4: with the split layout, a project named state would share exchange/state/ with the factory's state, and one
// named worktrees would have its checkout at its workspace's worktrees/.
const SPLIT_RESERVED_NAMES = ["state", "worktrees"];
const checkSplitProjectNames = (projects) =>
  Object.keys(isPlainObject(projects) ? projects : {})
    .filter((name) => SPLIT_RESERVED_NAMES.includes(name))
    .map((name) => ({ key: `projects.${name}`, reason: `a reserved name with the split layout (${SPLIT_RESERVED_NAMES.join(", ")}): its folders would clash with the factory's` }));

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
const PRUNE_LIMITS = {
  baseImages: { keepNewest: [1, 100], buildFreeGiB: [1, 10000] },
  uiRuns: { keepNewest: [1, 100000], keepDays: [1, 3650] },
};
const checkPrune = (merged) =>
  checkSection(merged, "prune", (prune) =>
    Object.entries(PRUNE_LIMITS).flatMap(([part, limits]) =>
      isPlainObject(prune[part])
        ? Object.entries(limits)
            .filter(([key, [low, high]]) => !Number.isInteger(prune[part][key]) || prune[part][key] < low || prune[part][key] > high)
            .map(([key, [low, high]]) => ({ key: `prune.${part}.${key}`, reason: `must be a whole number from ${low} to ${high}` }))
        : [{ key: `prune.${part}`, reason: "must be an object (see config/README.md)" }],
    ).concat(
      // PRN-R1, PRN-Q1: prune never deletes a VM disk: report is the only mode.
      !isPlainObject(prune.removedVms)
        ? [{ key: "prune.removedVms", reason: "must be an object (see config/README.md)" }]
        : prune.removedVms.mode === "report"
          ? []
          : [{ key: "prune.removedVms.mode", reason: 'must be "report": prune never deletes a VM disk (PRN-R11: nbs project remove does)' }],
    ),
  );

/** The host's `vm` section in its two parts: the sizes, and whether the image holds the general review's needs (CUT-R8). */
const splitVm = ({ generalReview = false, ...sizes }) => ({ generalReview, sizes });
const checkVm = (vm) => {
  if (!isPlainObject(vm)) return checkVmSizes("vm", vm, true);
  const { generalReview, sizes } = splitVm(vm);
  return [...checkVmSizes("vm", sizes, true), ...(typeof generalReview === "boolean" ? [] : [{ key: "vm.generalReview", reason: "must be true or false" }])];
};

/** The `follow` section with its default (FLW-D15): the timer sends the director's checked resolutions unless told not to. */
const withFollowDefaults = ({ sendResolutions = true } = {}) => ({ sendResolutions });
const checkFollow = (merged) =>
  merged.follow === undefined
    ? []
    : checkSection(merged, "follow", (follow) => (typeof withFollowDefaults(follow).sendResolutions === "boolean" ? [] : [{ key: "follow.sendResolutions", reason: "must be true or false" }]));

// RMT-D20: a full DNS name in lowercase; its last label starts with a letter, so an IP address is no name.
const DNS_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DNS_NAME = new RegExp(`^(?=.{1,253}$)(?:${DNS_LABEL}\\.)+(?=[a-z])${DNS_LABEL}$`);
// RMT-D20: before the @, the characters of an unquoted email address, except `*`: a login is one person's, never a
// pattern. After it, one label (github) or more. No `u` flag: with `i`, it would let some non-ASCII letters match.
const LOGIN_USER = "[A-Za-z0-9.!#$%&'+/=?^_`{|}~-]+";
const TAILSCALE_LOGIN = new RegExp(`^${LOGIN_USER}@${DNS_LABEL}(?:\\.${DNS_LABEL})*$`, "i");
const isTailscaleLogin = (login) => typeof login === "string" && TAILSCALE_LOGIN.test(login);

const checkUiRemote = (remote) =>
  isPlainObject(remote)
    ? [
        ...(typeof remote.name === "string" && DNS_NAME.test(remote.name)
          ? []
          : [{ key: "ui.remote.name", reason: "must be the host's full tailnet name in lowercase, like <machine>.<tailnet>.ts.net (no https://, port or final dot)" }]),
        ...(Array.isArray(remote.logins) && remote.logins.length > 0 && remote.logins.every(isTailscaleLogin)
          ? []
          : [{ key: "ui.remote.logins", reason: "must be a non-empty list of Tailscale logins, each like <user>@<provider>, in plain ASCII (no space, comma, quote, bracket or *)" }]),
      ]
    : [{ key: "ui.remote", reason: "must be an object (see config/README.md)" }];

// RMT-R2: optional, in the host file only. Its errors name that file themselves: for a missing name or logins,
// parseConfig would name the defaults.
const checkUi = ({ defaults, merged, files }) => {
  if (valueAt(defaults, "ui.remote") !== undefined) return [{ file: files.defaults, key: "ui.remote", reason: "set it in the host file only (remote access is one host's choice)" }];
  if (merged.ui === undefined) return [];
  return checkSection(merged, "ui", ({ remote }) => (remote === undefined ? [] : checkUiRemote(remote).map((error) => ({ file: files.host, ...error }))));
};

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
  // AGC-R7, AGC-Q9: the agents' tools the image installs, pinned.
  ...checkSection(merged, "mise", (mise) => [...checkVersion("mise.version", mise.version, NODE_VERSION, "2026.12.5"), ...checkChecksums("mise.sha256", mise.sha256, NODE_PLATFORMS)]),
  ...checkSection(merged, "codex", (codex) => [...checkVersion("codex.version", codex.version, NODE_VERSION, "0.174.0"), ...checkChecksums("codex.sha256", codex.sha256, NODE_PLATFORMS), ...(codex.helperSha256 === undefined ? [] : checkChecksums("codex.helperSha256", codex.helperSha256, NODE_PLATFORMS))]),
  ...checkSection(merged, "uv", (uv) => checkVersion("uv.version", uv.version, NODE_VERSION, "0.13.13")),
  // AGC-D10: optional; without it the image commits as the factory's identity.
  ...(merged.git === undefined
    ? []
    : checkSection(merged, "git", (git) => [
        ...(GIT_NAME.test(String(git.name ?? "")) ? [] : [{ key: "git.name", reason: "must be a plain name (letters, spaces, . ' -), e.g. Ada Lovelace" }]),
        ...(GIT_EMAIL.test(String(git.email ?? "")) ? [] : [{ key: "git.email", reason: "must be an email, e.g. 1234+ada@users.noreply.github.com" }]),
      ])),
  ...checkVm(merged.vm),
  ...checkSection(merged, "libvirt", (libvirt) =>
    typeof libvirt.pool === "string" ? checkVersion("libvirt.pool", libvirt.pool, LIBVIRT_NAME, "default") : [{ key: "libvirt.pool", reason: "must be a pool name, like default" }],
  ),
];

const PROJECT_KEYS = ["github", "vm", "testHost", "backupUrl"];
// PRM-D17: the backup repo's URL, when not derived from origin: a git@, ssh:// or https:// URL, or an absolute path.
const BACKUP_URL = /^(git@[A-Za-z0-9.-]+:[^\s]+|ssh:\/\/[^\s]+|https:\/\/[^\s]+|\/[^\s]*)$/;
// A github.com URL must name the backup repo gh's GH_REPO names; an https URL never carries a user or password.
const backupUrlFits = (url, github, name) => {
  if (typeof url !== "string" || !BACKUP_URL.test(url)) return false;
  if (/^(https|ssh):\/\/[^/]*:[^/@]*@/.test(url) || /^https:\/\/[^/]*@/.test(url)) return false;
  // Review: whatever the form (an alias of github.com could reach the project repo), the last segment is the backup repo.
  const last = url.replace(/\/+$/, "").split(/[/:]/).at(-1).replace(/\.git$/, "");
  if (last.toLowerCase() !== `${name}-nbs-backup`) return false;
  const onGitHub = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url);
  if (/github\.com/i.test(url) && !onGitHub) return false;
  if (!onGitHub) return true;
  const owner = String(github ?? "").split("/")[0].toLowerCase();
  return onGitHub[1].toLowerCase() === owner && onGitHub[2].toLowerCase() === `${name}-nbs-backup`;
};

const checkProjects = (projects) => {
  if (!isPlainObject(projects)) return [{ key: "projects", reason: "must be an object (may be empty)" }];
  return Object.entries(projects).flatMap(([name, project]) => [
    ...(PROJECT_NAME.test(name) ? [] : [{ key: `projects.${name}`, reason: `name: ${PROJECT_NAME_RULE}` }]),
    ...(isPlainObject(project) && GITHUB_REPO.test(String(project.github))
      ? []
      : [{ key: ["projects", name, "github"].join("."), reason: 'must be "owner/repo"' }]), // joined, so WS-R2's scan for hand-built mailbox paths does not mistake it for one
    ...(isPlainObject(project) && project.vm !== undefined ? checkVmSizes(`projects.${name}.vm`, project.vm, false) : []),
    // DEV-R1: the test-host profile, off unless set.
    ...(isPlainObject(project) && project.testHost !== undefined && typeof project.testHost !== "boolean"
      ? [{ key: `projects.${name}.testHost`, reason: "must be true or false" }]
      : []),
    ...(isPlainObject(project) && project.backupUrl !== undefined && !backupUrlFits(project.backupUrl, project.github, name)
      ? [{ key: `projects.${name}.backupUrl`, reason: `must be a git@, ssh:// or https:// URL, or an absolute path, of the backup repo <owner>/${name}-nbs-backup, without a user or password` }]
      : []),
    ...(isPlainObject(project) ? Object.keys(project).filter((key) => !PROJECT_KEYS.includes(key)) : []).map((key) => ({
      key: `projects.${name}.${key}`,
      reason: "unknown key (see config/README.md)",
    })),
  ]);
};

const toProject = (vmDefaults) => ([name, { github, vm, testHost, backupUrl }]) => {
  const [, owner, repo] = github.match(GITHUB_REPO);
  return { name, owner, repo, vm: { ...vmDefaults, ...vm }, testHost: testHost ?? false, ...(backupUrl ? { backupUrl } : {}) };
};

/**
 * Parses the two config files into checked values (pure).
 * @param {{defaults: object, host: object, hostName: string, files: {defaults: string, host: string}}} input
 *   the parsed JSON of both files, the host name and the files' paths (for error messages)
 * @returns {{ok: true, config: {hostName: string, root: string, node: {version: string, sha256: object}, projects: Array<{name, owner, repo, vm: {vcpus, memoryGiB, diskGiB}, testHost: boolean}>, ui?: {remote: {name: string, logins: string[]}}}}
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
  // LAY-R1: with the split layout, the root's default is its own; a root the host file sets wins.
  const split = merged.layout === "split" && defaults.layout === undefined;
  // A paths.root set to anything but a path is checked (and refused), never replaced by the default.
  const root = split ? (host.paths === undefined || (isPlainObject(host.paths) && host.paths.root === undefined) ? SPLIT_ROOT_DEFAULT : valueAt(host, "paths.root")) : valueAt(merged, "paths.root");
  const errors = [
    ...(HOST_NAME.test(hostName) ? [] : [{ file: files.host, key: "(host name)", reason: "lowercase letters, digits and dashes" }]),
    ...unknownKeys(merged),
    ...(split ? checkSplitRoot(root) : checkRoot(root)),
    ...(defaults.layout === undefined ? checkLayout(merged.layout) : [{ file: files.defaults, key: "layout", reason: "set it in the host file only (each host moves on its own)" }]),
    ...checkNode(merged),
    ...checkImageInputs(merged),
    ...checkPrune(merged),
    ...checkFollow(merged),
    ...checkUi({ defaults, merged, files }),
    ...checkProjects(merged.projects ?? {}),
    ...(split ? checkSplitProjectNames(merged.projects) : []),
  ].map((error) => ({ file: error.file ?? fileOf(error.key), ...error }));
  if (errors.length) return { ok: false, errors };
  const { generalReview, sizes } = splitVm(merged.vm);
  return {
    ok: true,
    config: {
      hostName,
      root,
      // LAY-R7: only when set, so the old layout parses as before.
      ...(split ? { layout: "split" } : {}),
      node: { version: merged.node.version, sha256: merged.node.sha256 },
      baseImage: { ubuntuRelease: merged.baseImage.ubuntuRelease, ubuntuBuild: merged.baseImage.ubuntuBuild, sha256: merged.baseImage.sha256 },
      claudeCode: { version: merged.claudeCode.version, sha256: merged.claudeCode.sha256 },
      ccusage: { version: merged.ccusage.version },
      mise: { version: merged.mise.version, sha256: merged.mise.sha256 },
      codex: { version: merged.codex.version, sha256: merged.codex.sha256, ...(merged.codex.helperSha256 ? { helperSha256: merged.codex.helperSha256 } : {}) },
      uv: { version: merged.uv.version },
      gitIdentity: merged.git ? { name: merged.git.name, email: merged.git.email } : null,
      // WS-D13: with the split layout, the instance's pool unless the host file names one; without, as before.
      libvirtPool: split ? (host.libvirt?.pool ?? INSTANCE_POOL) : merged.libvirt.pool,
      vm: sizes,
      generalReview,
      prune: {
        baseImages: { keepNewest: merged.prune.baseImages.keepNewest, buildFreeGiB: merged.prune.baseImages.buildFreeGiB },
        uiRuns: { keepNewest: merged.prune.uiRuns.keepNewest, keepDays: merged.prune.uiRuns.keepDays },
        removedVms: { mode: merged.prune.removedVms.mode },
      },
      follow: withFollowDefaults(merged.follow),
      // RMT-R2: only when set, so a host without remote access parses as before.
      ...(merged.ui?.remote ? { ui: { remote: { name: merged.ui.remote.name, logins: merged.ui.remote.logins } } } : {}),
      projects: Object.entries(merged.projects ?? {}).map(toProject(sizes)),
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
