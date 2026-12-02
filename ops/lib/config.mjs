// Factory configuration (HOST-R2, ADR-0002): config/defaults.json merged with config/hosts/<host>.json,
// parsed once into checked values. Keys are documented in config/README.md.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const HOST_NAME = /^[a-z0-9][a-z0-9-]*$/;
const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;
const GITHUB_REPO = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)$/;
const NODE_VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NODE_PLATFORMS = ["linux-x64", "linux-arm64"];
const SAFE_ABSOLUTE_PATH = /^(\/[A-Za-z0-9._-]+)+$/;

const KNOWN_KEYS = { "": ["paths", "node", "projects"], paths: ["root"], node: ["version", "sha256"] };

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
    const section = prefix ? merged[prefix] : merged;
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

const checkNode = (node) => {
  if (!isPlainObject(node)) return [{ key: "node", reason: "must be an object with version and sha256" }];
  const versionErrors = NODE_VERSION.test(String(node.version)) ? [] : [{ key: "node.version", reason: "must look like 24.11.1" }];
  const sha256Errors = isPlainObject(node.sha256)
    ? Object.entries(node.sha256)
        .filter(([platform, sum]) => !NODE_PLATFORMS.includes(platform) || !SHA256.test(String(sum)))
        .map(([platform]) => ({
          key: `node.sha256.${platform}`,
          reason: NODE_PLATFORMS.includes(platform) ? "must be 64 lowercase hex characters" : `unknown platform (${NODE_PLATFORMS.join(", ")})`,
        }))
    : [{ key: "node.sha256", reason: "must map a platform (linux-x64, linux-arm64) to its SHA-256" }];
  return [...versionErrors, ...sha256Errors];
};

const checkProjects = (projects) => {
  if (!isPlainObject(projects)) return [{ key: "projects", reason: "must be an object (may be empty)" }];
  return Object.entries(projects).flatMap(([name, project]) => [
    ...(PROJECT_NAME.test(name) ? [] : [{ key: `projects.${name}`, reason: "name: lowercase letters, digits and dashes, starting with a letter" }]),
    ...(isPlainObject(project) && GITHUB_REPO.test(String(project.github))
      ? []
      : [{ key: `projects.${name}.github`, reason: 'must be "owner/repo"' }]),
    ...(isPlainObject(project) ? Object.keys(project).filter((key) => key !== "github") : []).map((key) => ({
      key: `projects.${name}.${key}`,
      reason: "unknown key (see config/README.md)",
    })),
  ]);
};

const toProject = ([name, { github }]) => {
  const [, owner, repo] = github.match(GITHUB_REPO);
  return { name, owner, repo };
};

/**
 * Parses the two config files into checked values (pure).
 * @param {{defaults: object, host: object, hostName: string, files: {defaults: string, host: string}}} input
 *   the parsed JSON of both files, the host name and the files' paths (for error messages)
 * @returns {{ok: true, config: {hostName: string, root: string, node: {version: string, sha256: object}, projects: Array<{name, owner, repo}>}}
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
    ...checkNode(merged.node),
    ...checkProjects(merged.projects ?? {}),
  ].map((error) => ({ file: error.file ?? fileOf(error.key), ...error }));
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      hostName,
      root: merged.paths.root,
      node: { version: merged.node.version, sha256: merged.node.sha256 },
      projects: Object.entries(merged.projects ?? {}).map(toProject),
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
