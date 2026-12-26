// Pure core of ops/build-base-image.mjs (IMG-R1, R3–R5): from the config, the observed host and a UTC
// stamp, the plan that builds one new base image. The shell observes, applies, and talks to libvirt.
import { STATUS_DISK_SERIAL, SUCCESS_MARKER, buildMetaData, buildUserData, guestBuildScript } from "./base-image-content.mjs";
import { baseImageFiles, baseImageName, buildVmName, nodePlatform, ubuntuArch, ubuntuImageFile, ubuntuImageUrl } from "./layout.mjs";
import { emptyPlan, gib } from "./plan.mjs";
import { planPrune } from "./prune-images-plan.ts";

export const REQUIRED_TOOLS = ["virsh", "virt-install", "qemu-img", "xorriso"];

/** Build VM size: fits next to a desktop session (spec, Constraints). */
const BUILD_VM = { memoryMiB: 2048, vcpus: 2, diskGiB: 20, timeoutMinutes: 45 };

/** A UTC stamp for file names: 2026-12-02T03:12:45Z → 20261202T0312Z. */
export const stampOf = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\d{2}\.\d{3}Z$/, "Z");

/** Paths of one build, all in the pool's folder (layout.mjs's baseImageFiles, WS-R2). */
export const buildPaths = baseImageFiles;

const planChecks = (config, facts) => {
  if (facts.platform !== "linux") return [`the factory runs on Linux (this is ${facts.platform})`];
  if (!ubuntuArch(facts.arch) || !nodePlatform(facts.arch)) return [`unsupported architecture: ${facts.arch}`];
  const missingTools = REQUIRED_TOOLS.filter((tool) => !facts.commands[tool]);
  const pool = facts.pool;
  const checksums = [
    ...(config.baseImage.sha256[ubuntuArch(facts.arch)] ? [] : [`config baseImage.sha256 has no checksum for ${ubuntuArch(facts.arch)}`]),
    ...(config.node.sha256[nodePlatform(facts.arch)] ? [] : [`config node.sha256 has no checksum for ${nodePlatform(facts.arch)}`]),
    ...(config.claudeCode.sha256[nodePlatform(facts.arch)] ? [] : [`config claudeCode.sha256 has no checksum for ${nodePlatform(facts.arch)}`]),
    ...(config.mise.sha256[nodePlatform(facts.arch)] ? [] : [`config mise.sha256 has no checksum for ${nodePlatform(facts.arch)}`]),
    ...(config.codex.sha256[nodePlatform(facts.arch)] ? [] : [`config codex.sha256 has no checksum for ${nodePlatform(facts.arch)}`]),
    ...(config.generalReview && !config.codex.helperSha256?.[nodePlatform(facts.arch)] ? [`config codex.helperSha256 has no checksum for ${nodePlatform(facts.arch)} (vm.generalReview is on)`] : []),
  ];
  return [
    ...(missingTools.length ? [`missing tools: ${missingTools.join(", ")} (Debian: virtinst, qemu-utils, xorriso)`] : []),
    ...(pool.error ? [`libvirt pool ${config.libvirtPool}: ${pool.error} (is your user in group libvirt?)`] : []),
    ...(!pool.error && !pool.active ? [`libvirt pool ${config.libvirtPool} is not active: virsh pool-start ${config.libvirtPool}`] : []),
    ...(!pool.error && !pool.writable ? [`${pool.path} is not writable by you`] : []),
    ...checksums,
    ...(facts.repo.error ? [`cannot read the repo with git: ${facts.repo.error}`] : []),
    ...(facts.kit.error ? [`cannot read kit/agent-setup from the repo (AGC-R7): ${facts.kit.error}`] : []),
    ...(facts.generalReviewProof?.error ? [`cannot read ${facts.generalReviewProof.source} from the repo (CUT-R8): ${facts.generalReviewProof.error}`] : []),
    ...(facts.vmLayer ?? []).filter((file) => file.error).map((file) => `cannot read ${file.source} from the repo (IMG-R14): ${file.error}`),
  ];
};

/** Free space a build needs in the pool (IMG-R16, PRN-R1: prune.baseImages.buildFreeGiB). */
export const buildFreeBytes = (config) => config.prune.baseImages.buildFreeGiB * 2 ** 30;

/**
 * IMG-R16: room for the build, pruning by the keep rule first when short (IMG-R17).
 * @param {{freeBytes?: number, error?: string, prune?: object}} space free bytes in the pool's filesystem, and
 *   planPrune's facts when short of room
 */
const planSpace = (config, poolPath, space) => {
  const neededBytes = buildFreeBytes(config);
  if (space.error) return { ...emptyPlan(), stops: [`cannot read the free space in ${poolPath}: ${space.error}`] };
  if (space.freeBytes >= neededBytes) return emptyPlan();
  const short = `${gib(space.freeBytes)} free in ${poolPath}; a build needs ${gib(neededBytes)}`;
  const prune = planPrune(space.prune, { keepNewest: config.prune.baseImages.keepNewest });
  if (prune.stops.length) return { ...emptyPlan(), stops: [`${short}, and the keep rule cannot be applied:`, ...prune.stops] };
  if (prune.actions.length === 0) return { ...emptyPlan(), stops: [`${short}, and there is nothing to prune (the kept images, prune.baseImages.keepNewest, and those VMs use stay): free space there by hand`] };
  const after = space.freeBytes + prune.freedBytes;
  const outlook = after >= neededBytes
    ? `${short}: pruning first`
    : `${short}, still short after pruning: about ${gib(after)} free after pruning, a build needs ${gib(neededBytes)}: the build stops at the check`;
  return { ...emptyPlan(), actions: [...prune.actions, { type: "checkFreeSpace", path: poolPath, needBytes: neededBytes }], notes: [outlook, ...prune.notes] };
};

/** AGC-D10: the agents' commit identity when the config names none: the factory's, never a guess at the user's. */
export const FACTORY_GIT_IDENTITY = { name: "nbs agent", email: "agent@nbs.invalid" };
const gitIdentityOf = (config) => config.gitIdentity ?? FACTORY_GIT_IDENTITY;

/** The manifest written next to the image (IMG-R4). */
export const imageManifest = (config, facts, stamp) => ({
  image: `${baseImageName(stamp)}.qcow2`,
  built: stamp,
  arch: facts.arch,
  ubuntu: { release: config.baseImage.ubuntuRelease, build: config.baseImage.ubuntuBuild, sha256: config.baseImage.sha256[ubuntuArch(facts.arch)] },
  node: { version: config.node.version, sha256: config.node.sha256[nodePlatform(facts.arch)] },
  claudeCode: { version: config.claudeCode.version, sha256: config.claudeCode.sha256[nodePlatform(facts.arch)] },
  ccusage: { version: config.ccusage.version },
  mise: { version: config.mise.version, sha256: config.mise.sha256[nodePlatform(facts.arch)] },
  codex: { version: config.codex.version, sha256: config.codex.sha256[nodePlatform(facts.arch)], ...(config.generalReview ? { helperSha256: config.codex.helperSha256[nodePlatform(facts.arch)] } : {}) },
  uv: { version: config.uv.version },
  // AGC-R7: what decides whether an image is still the kit's (the tree's digest, like a commit for one folder).
  kit: { tree: facts.kit.tree },
  git: gitIdentityOf(config),
  repo: { commit: facts.repo.commit, uncommittedChanges: facts.repo.dirty },
});

/**
 * The plan that builds one new base image (pure).
 * @param {object} config parsed config (ops/lib/config.mjs)
 * @param {object} facts platform, arch, commands (name → path|null), pool ({path, active, writable} or {error}),
 *   upstreamExists, repo ({commit, dirty}), kit ({tree, archiveBase64} or {error}: AGC-R7),
 *   vmLayer (VM_LAYER entries with base64 content, or {source, error}: IMG-R14), generalReviewProof (the same, for the
 *   sandbox's proof; only with config.generalReview: CUT-R8)
 * @param {string} stamp from stampOf(now)
 */
export const planBaseImage = (config, facts, stamp) => {
  const checks = planChecks(config, facts);
  if (checks.length) return { ...emptyPlan(), stops: checks };
  // IMG-R18 (review F3): the stamp names every file of a build; another build of the same minute owns them.
  if (facts.stampTaken?.error) return { ...emptyPlan(), stops: [`cannot tell whether the stamp ${stamp} is free (${facts.stampTaken.error})`] };
  if (facts.stampTaken?.length) return { ...emptyPlan(), stops: [`another build already uses the stamp ${stamp} (${facts.stampTaken.join(", ")}): run again in a minute`] };
  const space = planSpace(config, facts.pool.path, facts.space);
  if (space.stops.length) return { ...emptyPlan(), stops: space.stops };
  const arch = ubuntuArch(facts.arch);
  const { ubuntuRelease, ubuntuBuild } = config.baseImage;
  const upstream = `${facts.pool.path}/${ubuntuImageFile(ubuntuRelease, ubuntuBuild, arch)}`;
  const paths = buildPaths(facts.pool.path, stamp);
  const script = guestBuildScript({ arch: facts.arch, node: config.node, claudeCode: config.claudeCode, ccusage: config.ccusage, mise: config.mise, codex: config.codex, uv: config.uv, kitTree: facts.kit.tree, gitIdentity: gitIdentityOf(config), vmLayer: facts.vmLayer, generalReview: config.generalReview ? { proofBase64: facts.generalReviewProof.base64 } : null });
  // IMG-R3: a file already in the pool is checked again before every build: anyone who can write there could have replaced it.
  const download = facts.upstreamExists
    ? [{ type: "verifyImage", sha256: config.baseImage.sha256[arch], path: upstream }]
    : [{ type: "downloadImage", url: ubuntuImageUrl(ubuntuRelease, ubuntuBuild, arch), sha256: config.baseImage.sha256[arch], target: upstream }];
  return {
    ...emptyPlan(),
    actions: [
      ...space.actions,
      ...download,
      { type: "writeSeed", dir: paths.seedDir, iso: paths.seedIso, userData: buildUserData(script, facts.kit.archiveBase64), metaData: buildMetaData(stamp) },
      { type: "createOverlay", backing: upstream, path: paths.overlay, sizeGiB: BUILD_VM.diskGiB },
      { type: "runBuildVm", name: buildVmName(stamp), overlay: paths.overlay, seedIso: paths.seedIso, statusDisk: paths.statusDisk, statusSerial: STATUS_DISK_SERIAL, consoleLog: paths.consoleLog, osVariant: `ubuntu${ubuntuRelease}`, ...BUILD_VM },
      {
        type: "publishImage",
        overlay: paths.overlay,
        statusDisk: paths.statusDisk,
        seedDir: paths.seedDir,
        seedIso: paths.seedIso,
        successMarker: SUCCESS_MARKER,
        target: paths.image,
        manifestPath: paths.manifest,
        manifest: imageManifest(config, facts, stamp),
        pool: config.libvirtPool,
      },
    ],
    // IMG-R18: what build-base-image removes when the build fails, whatever the failure. The console log stays.
    cleanup: {
      buildVm: buildVmName(stamp),
      paths: [paths.overlay, paths.statusDisk, paths.seedDir, paths.seedIso, `${paths.image}.part`],
      manifest: paths.manifest,
      image: paths.image,
    },
    notes: [
      ...space.notes,
      ...(facts.repo.dirty ? ["the repo has uncommitted changes: the manifest notes the tree was not clean"] : []),
      ...(facts.kit.dirty ? ["kit/agent-setup has uncommitted changes: the image gets its last commit only"] : []),
      ...(config.gitIdentity ? [] : [`no git identity in the config (git.name, git.email): agents commit as ${FACTORY_GIT_IDENTITY.name} <${FACTORY_GIT_IDENTITY.email}> (IMG-Q9 wants yours: set it in the host file)`]),
    ],
  };
};

/** Folder of a libvirt pool, from `virsh pool-dumpxml`. */
export const parsePoolPath = (xml) => xml.match(/<target>\s*<path>([^<]+)<\/path>/)?.[1] ?? null;

/** True when `virsh pool-info` says the pool is running. */
export const parsePoolActive = (info) => /^State:\s+running$/m.test(info);
