// The hourly service as install-host installs it (spec docs/specs/HRLY-hourly-service.md, HRLY-R5, HRLY-D4): its
// systemd units and the engine copy it runs. Pure.
import { createHash } from "node:crypto";
import { FACTORY, NODE_BASE, NODE_BIN } from "./layout.mjs";
import { combinePlans, emptyPlan } from "./plan.mjs";

/** HRLY-D4: the installed engine, behind a link switched atomically (like the factory's Node, ADR-0004). */
export const ENGINE_LINK = `${NODE_BASE}/engine`;
export const HOURLY_SERVICE_PATH = "/etc/systemd/system/nbs-hourly.service";
export const HOURLY_TIMER_PATH = "/etc/systemd/system/nbs-hourly.timer";
const TIMER = "nbs-hourly.timer";

/** HRLY-R5: the service, oneshot as factory, limited in time, sandboxed (only the factory's root folder writable). */
export const hourlyServiceUnit = (config) =>
  [
    "# Written by ops/install-host.mjs (docs/specs/HRLY-hourly-service.md): changes are replaced at its next run.",
    "[Unit]",
    "Description=nbs hourly pass: the review queue (to-review.md)",
    "",
    "[Service]",
    "Type=oneshot",
    `User=${FACTORY}`,
    `Group=${FACTORY}`,
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/hourly.mjs --host ${config.hostName}`,
    "TimeoutStartSec=15min",
    "NoNewPrivileges=yes",
    "ProtectSystem=strict",
    "ProtectHome=yes",
    "PrivateTmp=yes",
    `ReadWritePaths=${config.root}`,
    "",
  ].join("\n");

/** HRLY-R5: every hour; a pass missed while the host was off runs at the next boot. */
export const hourlyTimerUnit = () =>
  [
    "# Written by ops/install-host.mjs (docs/specs/HRLY-hourly-service.md): changes are replaced at its next run.",
    "[Unit]",
    "Description=Runs nbs-hourly.service every hour",
    "",
    "[Timer]",
    "OnCalendar=hourly",
    "Persistent=true",
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n");

const TEST_FILE = /\.(test|integration|testhost)\.mjs$/;

/** HRLY-D4: what the engine copy holds: the scripts of ops/ without their tests, and config/'s JSON. */
export const isEngineFile = (path) =>
  !path.split("/").includes("..") && ((path.startsWith("ops/") && path.endsWith(".mjs") && !TEST_FILE.test(path)) || (path.startsWith("config/") && path.endsWith(".json")));

/** HRLY-D4: the engine's digest: every file's path and content, length-prefixed, in path order. */
export const engineDigest = (files) => {
  const hash = createHash("sha256");
  for (const { path, content } of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    for (const part of [path, content]) hash.update(`${Buffer.byteLength(part)}:`).update(part);
  }
  return hash.digest("hex");
};

/** HRLY-D4: the folder of one engine version. */
export const engineFolder = (digest) => `${NODE_BASE}/engine-${digest.slice(0, 16)}`;

const ROOT_FILE = (path, content) => ({ path, kind: "file", owner: "root", group: "root", mode: 0o644, content });

const planUnit = (path, content, observed) => {
  if (observed === null || observed === undefined) return { ...emptyPlan(), actions: [{ type: "createFile", ...ROOT_FILE(path, content) }] };
  return observed === content ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "replaceFile", ...ROOT_FILE(path, content) }] };
};

/**
 * HRLY-R5, HRLY-D4: the engine copy, the units and the timer.
 * @param {{hostName: string, root: string}} config
 * @param {string} repoDir the checkout install-host runs from
 * @param {{engine: {files: Array<{path: string, content: string}>, linkTarget: string|null, folderExists: boolean},
 *   units: {service: string|null, timer: string|null}, timer: {enabled: boolean, active: boolean}}} facts files: the
 *   checkout's engine files; linkTarget: where /opt/nbs/engine points; folderExists: the folder of this digest
 */
export const planHourlyService = (config, repoDir, facts) => {
  const folder = engineFolder(engineDigest(facts.engine.files));
  const folderName = folder.split("/").pop();
  const engine =
    facts.engine.linkTarget === folderName
      ? emptyPlan()
      : {
          ...emptyPlan(),
          actions: [
            ...(facts.engine.folderExists ? [] : [{
                    type: "installEngine",
                    source: repoDir,
                    target: folder,
                    staging: `${folder}.nbs-new`,
                    files: facts.engine.files.map((file) => file.path).sort(),
                    owner: "root",
                    dirMode: 0o755,
                    fileMode: 0o644,
                  }]),
            { type: "pointLink", link: ENGINE_LINK, target: folderName },
          ],
        };
  const units = combinePlans(planUnit(HOURLY_SERVICE_PATH, hourlyServiceUnit(config), facts.units.service), planUnit(HOURLY_TIMER_PATH, hourlyTimerUnit(), facts.units.timer));
  const reload = units.actions.length ? { ...emptyPlan(), actions: [{ type: "daemonReload" }] } : emptyPlan();
  const fresh = facts.units.timer === null || facts.units.timer === undefined;
  const timer = fresh || !facts.timer.enabled || !facts.timer.active ? { ...emptyPlan(), actions: [{ type: "enableTimer", unit: TIMER }] } : emptyPlan();
  return combinePlans(engine, units, reload, timer);
};
