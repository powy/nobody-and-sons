// Pure core of ops/vm-log-key.mjs (spec docs/specs/HRLY-hourly-service.md, HRLY-R8): one SSH key per project VM,
// for factory to copy the VM's logs. From the config and the observed host, the plan that makes, checks, rotates or
// removes it. The shell (ops/lib/vm-log-key.mjs) observes and applies; install-host plans it for every project.
import { FACTORY, PUBLISHED_KEYS_DIR, VM_KEYS_DIR } from "./layout.mjs";
import { combinePlans, describeAction, emptyPlan, planPath } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

/** The files of one project's key (HRLY-R8) and its published public halves (HRLY-D5). */
export const logKeyPaths = (project) => {
  const dir = `${VM_KEYS_DIR}/${project}`;
  return {
    dir,
    key: `${dir}/id_ed25519`,
    pub: `${dir}/id_ed25519.pub`,
    nextKey: `${dir}/id_ed25519.next`,
    nextPub: `${dir}/id_ed25519.next.pub`,
    knownHosts: `${dir}/known_hosts`,
    published: `${PUBLISHED_KEYS_DIR}/${project}.pub`,
    publishedNext: `${PUBLISHED_KEYS_DIR}/${project}.next.pub`,
  };
};

/** The comment that marks the key, in its files and in the VM's authorized_keys (HRLY-R9). */
export const keyComment = (project) => `nbs-log-copy:${project}`;

const ED25519_KEY = /^(ssh-ed25519 [A-Za-z0-9+/]+={0,2})(?: [^\n]*)?$/;

/**
 * The published form of a public key file: its one ed25519 key with the project's comment, or null when the
 * text isn't exactly one ed25519 public key (no options, no second key).
 */
export const publicKeyLine = (text, project) => {
  const lines = text.split("\n").filter((line) => line.trim());
  const key = lines.length === 1 ? lines[0].trim().match(ED25519_KEY)?.[1] : null;
  return key ? `${key} ${keyComment(project)}\n` : null;
};

/** A known_hosts line create-vm pins: an IPv4 address and an ed25519 key, nothing else (it comes from the VM). */
const PIN_LINE = /^\d{1,3}(\.\d{1,3}){3} ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/;

/** Whether the pinned known_hosts text is only address + ed25519 lines (comments allowed), at least one. */
export const parsePin = (text) => {
  const lines = text.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
  if (!lines.length) return { ok: false, error: "it holds no host key" };
  const bad = lines.filter((line) => !PIN_LINE.test(line));
  return bad.length ? { ok: false, error: `${bad.length} line(s) are not "<address> ssh-ed25519 <key>"` } : { ok: true };
};

/** A project's name, as config.mjs accepts it: also what keeps --remove inside VM_KEYS_DIR. */
const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;

const factoryDir = (path) => ({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o700 });
const factoryFile = (path, mode) => ({ path, kind: "file", owner: FACTORY, group: FACTORY, mode });
const PUBLISHED_DIR = { path: PUBLISHED_KEYS_DIR, kind: "dir", owner: "root", group: "root", mode: 0o755 };

const observed = (facts, path) => facts.paths[path] ?? { exists: false };
const exists = (facts, path) => observed(facts, path).exists === true;

/**
 * A key pair: made when both halves are missing, its owners and modes fixed when both exist; half a pair, a link or a
 * pair whose halves don't match stops (nothing is overwritten: a key is only ever made where none is).
 */
const planKeyPair = (facts, project, keyPath, pubPath, matches) => {
  const key = observed(facts, keyPath);
  const pub = observed(facts, pubPath);
  if (!key.exists && !pub.exists) return { ...emptyPlan(), actions: [{ type: "generateKey", path: keyPath, comment: keyComment(project), owner: FACTORY }] };
  if (!key.exists || !pub.exists) {
    const [present, absent] = key.exists ? [keyPath, pubPath] : [pubPath, keyPath];
    return { ...emptyPlan(), stops: [`${present} exists without ${absent}: delete it by hand and run again (a lost key is made again)`] };
  }
  if (matches === false) return { ...emptyPlan(), stops: [`${keyPath} and ${pubPath} do not match: delete both by hand and run again (a lost key is made again)`] };
  return combinePlans(planPath(factoryFile(keyPath, 0o600), key), planPath(factoryFile(pubPath, 0o644), pub));
};

// The known_hosts copy of the pin create-vm wrote: written again when it differs (a recreated VM has a new host key).
const planKnownHosts = (facts, paths) => {
  const { pin } = facts;
  if (pin.error) return { ...emptyPlan(), notes: [`the VM's pinned host key can't be read (${pin.error}): the known_hosts copy is made at a later run`] };
  if (pin.text === null || pin.text === undefined) {
    return { ...emptyPlan(), notes: [`no host key pinned for ${vmName(facts.projectName)} yet at ${pin.path} (create-vm writes it): the known_hosts copy is made at the next run`] };
  }
  const parsed = parsePin(pin.text);
  if (!parsed.ok) return { ...emptyPlan(), stops: [`${pin.path}: ${parsed.error}; recreate it with create-vm, or fix it by hand`] };
  if (facts.texts.knownHosts !== pin.text) return { ...emptyPlan(), actions: [{ type: "writeAsFactory", path: paths.knownHosts, content: pin.text, mode: 0o644, from: pin.path }] };
  return planPath(factoryFile(paths.knownHosts, 0o644), observed(facts, paths.knownHosts));
};

// HRLY-D5: published when the root-owned copy differs from the key's public half (or the key is new).
const planPublished = (facts, project, { source, target, sourceText, targetText, fresh }) => {
  const wanted = sourceText ? publicKeyLine(sourceText, project) : null;
  if (!fresh && sourceText && !wanted) return { ...emptyPlan(), stops: [`${source} is not one ed25519 public key`] };
  const same = !fresh && wanted !== null && targetText === wanted;
  const publish = same ? [] : [{ type: "publishKey", source, target, project }];
  return combinePlans(same ? planPath({ ...PUBLISHED_DIR, path: target, kind: "file", mode: 0o644 }, observed(facts, target)) : emptyPlan(), { ...emptyPlan(), actions: publish });
};

// Every managed path must be a plain folder or file: root never follows or removes a link factory could plant.
const managedPaths = (paths) => [VM_KEYS_DIR, paths.dir, paths.key, paths.pub, paths.nextKey, paths.nextPub, paths.knownHosts, PUBLISHED_KEYS_DIR, paths.published, paths.publishedNext];
const linkStops = (facts, paths) =>
  managedPaths(paths)
    .filter((path) => observed(facts, path).exists && !["dir", "file"].includes(observed(facts, path).kind))
    .map((path) => `${path} is a ${observed(facts, path).kind}, not a plain folder or file: remove it by hand`);

const unreadable = (facts, paths) => [VM_KEYS_DIR, paths.dir, paths.key, paths.pub, paths.nextKey, paths.nextPub].some((path) => observed(facts, path).unreadable);

// Default mode: everything as it should be, a rotation under way kept as it is.
const planEnsure = (facts, project, paths) => {
  if (unreadable(facts, paths)) return { ...emptyPlan(), notes: [`${paths.dir}: cannot be checked without root (run with sudo)`] };
  const rotating = exists(facts, paths.nextKey) || exists(facts, paths.nextPub);
  const current = planKeyPair(facts, project, paths.key, paths.pub, facts.keyMatches);
  const next = rotating ? planKeyPair(facts, project, paths.nextKey, paths.nextPub, facts.nextMatches) : emptyPlan();
  const nextGenerated = next.actions.some((action) => action.type === "generateKey");
  const plan = combinePlans(
    planPath(factoryDir(VM_KEYS_DIR), observed(facts, VM_KEYS_DIR)),
    planPath(factoryDir(paths.dir), observed(facts, paths.dir)),
    current,
    rotating && !nextGenerated ? next : emptyPlan(),
    planKnownHosts(facts, paths),
    planPath(PUBLISHED_DIR, observed(facts, PUBLISHED_KEYS_DIR)),
    planPublished(facts, project, {
      source: paths.pub,
      target: paths.published,
      sourceText: facts.texts.pub,
      targetText: facts.texts.published,
      fresh: current.actions.some((action) => action.type === "generateKey"),
    }),
    rotating && !nextGenerated
      ? planPublished(facts, project, { source: paths.nextPub, target: paths.publishedNext, sourceText: facts.texts.nextPub, targetText: facts.texts.publishedNext, fresh: false })
      : exists(facts, paths.publishedNext)
        ? { ...emptyPlan(), actions: [{ type: "removeFile", path: paths.publishedNext }] }
        : emptyPlan(),
    rotating ? { ...emptyPlan(), notes: [`a key rotation is under way: run provision-vm ${project} (it authorizes both keys), then vm-log-key ${project} --rotate`] } : emptyPlan(),
  );
  return plan.stops.length ? { ...emptyPlan(), stops: plan.stops } : plan;
};

// HRLY-D6: two runs around a provision-vm run; the next key replaces the current one only after a login with it.
const planRotate = (facts, project, paths) => {
  const ensure = planEnsure(facts, project, paths);
  if (ensure.stops.length) return ensure;
  if (unreadable(facts, paths)) return { ...emptyPlan(), stops: [`${paths.dir}: cannot be read without root (run with sudo)`] };
  if (!exists(facts, paths.key)) return { ...emptyPlan(), stops: [`${project} has no key yet: run vm-log-key ${project} without --rotate first`] };
  const name = vmName(project);
  if (!exists(facts, paths.nextKey)) {
    return combinePlans(
      { ...ensure, notes: [] },
      {
        ...emptyPlan(),
        actions: [
          { type: "generateKey", path: paths.nextKey, comment: keyComment(project), owner: FACTORY },
          { type: "publishKey", source: paths.nextPub, target: paths.publishedNext, project },
        ],
        notes: [`then run provision-vm ${project} (it authorizes both keys in ${name}), then vm-log-key ${project} --rotate again: it logs in with the new key before dropping the old one`],
      },
    );
  }
  // The next half must be published as it is before a login: provision-vm authorizes only what is published.
  const publishedNext = facts.texts.nextPub ? publicKeyLine(facts.texts.nextPub, project) : null;
  if (!publishedNext || facts.texts.publishedNext !== publishedNext) return ensure;
  const pinReady = facts.pin.text && parsePin(facts.pin.text).ok;
  const stops = [
    ...(facts.vm.running ? [] : [`${name} is not running: start it (the new key must log in before the old one goes)`]),
    ...(facts.vm.running && !facts.vm.address ? [`${name} has no IPv4 address yet`] : []),
    ...(pinReady ? [] : [`no usable pinned host key for ${name}: the new key can't log in`]),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  return combinePlans(
    { ...ensure, notes: [] },
    {
      ...emptyPlan(),
      actions: [
        { type: "testLogin", name, key: paths.nextKey, knownHostsFile: paths.knownHosts, address: facts.vm.address },
        { type: "promoteKey", from: paths.nextKey, to: paths.key, owner: FACTORY },
        { type: "publishKey", source: paths.pub, target: paths.published, project },
        { type: "removeFile", path: paths.publishedNext },
      ],
      notes: [`then run provision-vm ${project}: it removes the old key from ${name}`],
    },
  );
};

const planRemove = (facts, paths) => {
  if (observed(facts, VM_KEYS_DIR).unreadable || observed(facts, paths.dir).unreadable) return { ...emptyPlan(), stops: [`${paths.dir}: cannot be read without root (run with sudo)`] };
  return {
    ...emptyPlan(),
    actions: [
      ...(exists(facts, paths.dir) ? [{ type: "removeTree", path: paths.dir }] : []),
      ...[paths.published, paths.publishedNext].filter((path) => exists(facts, path)).map((path) => ({ type: "removeFile", path })),
    ],
  };
};

// Read-only: what the default mode would change is reported as a problem.
const planCheck = (facts, project, paths) => {
  if (unreadable(facts, paths)) return { ...emptyPlan(), stops: [`${paths.dir}: cannot be checked without root (run with sudo)`] };
  const ensure = planEnsure(facts, project, paths);
  return {
    stops: [...ensure.stops, ...ensure.actions.map((action) => `not as it should be: vm-log-key ${project} would ${describeAction(action)}`)],
    actions: [],
    notes: [...(facts.fingerprint ? [`key: ${facts.fingerprint}`] : []), ...ensure.notes],
  };
};

/**
 * The plan for one project's key (pure).
 * @param {{projects: {name: string}[]}} config parsed config (ops/lib/config.mjs)
 * @param {object} facts projectName; paths (path → observePath's value, for the folders and files of logKeyPaths and
 *   VM_KEYS_DIR, PUBLISHED_KEYS_DIR); texts {pub, nextPub, knownHosts, published, publishedNext} (null when missing,
 *   undefined when unreadable); keyMatches, nextMatches (whether each private key gives its public half; null when
 *   unknown); fingerprint (ssh-keygen -l's line, or null); pin ({path, text: null when missing} or {error});
 *   vm ({running, address}: read for --rotate)
 * @param {"ensure"|"rotate"|"remove"|"check"} mode
 */
export const planVmLogKey = (config, facts, mode) => {
  const project = facts.projectName;
  if (typeof project !== "string" || !PROJECT_NAME.test(project)) return { ...emptyPlan(), stops: [`${JSON.stringify(project)} is not a project name (lowercase letters, digits, dashes, starting with a letter)`] };
  const paths = logKeyPaths(project);
  const links = linkStops(facts, paths);
  if (links.length) return { ...emptyPlan(), stops: links };
  const declared = config.projects.some((candidate) => candidate.name === project);
  if (mode === "remove") {
    return declared ? { ...emptyPlan(), stops: [`${project} is still declared in the host file: remove it there first; --remove is for a removed project`] } : planRemove(facts, paths);
  }
  if (!declared) return { ...emptyPlan(), stops: [`unknown project ${project}: declare it in the host file (projects.<name>.github); a removed project's key goes with --remove`] };
  if (mode === "rotate") return planRotate(facts, project, paths);
  if (mode === "check") return planCheck(facts, project, paths);
  return planEnsure(facts, project, paths);
};
