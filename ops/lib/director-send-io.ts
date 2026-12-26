// CUT-S2: nbs director send's edges (spec docs/specs/CUT-cut-and-review-once.md, CUT-R11), run as the user: the folder
// read without following a link, the VM's state from libvirt, the one SSH script that checks and installs.
import { lstatSync, readdirSync } from "node:fs";
import type { Stats } from "node:fs";
import { join, resolve } from "node:path";
import { FILE_MAX, SENT_NAMES, sendReport, sendScript, sentFolderProblem, sentPayload, sentTextProblem } from "./director-send-plan.ts";
import type { SendResult, SentEntry, SentFile } from "./director-send-plan.ts";
import { readPlainFile } from "./host.mjs";
import { observeDomain, runInVm, vmAccess } from "./nbs-vm.mjs";
import { runStamp } from "./plan.mjs";
import { printable } from "./pr-plan.mjs";
import { vmName } from "./vm-content.mjs";

type Project = { name: string };
type VmAccess = { address?: string; knownHostsFile?: string; error?: string };
/** The VM's reads and its script's run (nbs-vm.mjs). */
type Vm = {
  observeDomain: (name: string) => { domainState: string | null; domainError?: string };
  vmAccess: (config: object, project: Project) => VmAccess;
  runInVm: (access: VmAccess, script: string, options: { input: string }) => SendResult;
};
type Options = { dryRun: boolean; clock: () => Date; say: (line: string) => void; complain: (line: string) => void; vm?: Vm };

const typeOf = (stat: Stats): SentEntry["type"] => {
  if (stat.isSymbolicLink()) return "link";
  if (stat.isDirectory()) return "folder";
  return stat.isFile() ? "file" : "other";
};

/** The entry at `path` in the folder, then what it holds: a link, or a name starting with a dot, is never entered. */
const walk = (root: string, path: string): SentEntry[] => {
  const stat = lstatSync(join(root, path));
  const type = typeOf(stat);
  const entry = { path, type, size: type === "file" ? stat.size : 0 };
  if (type !== "folder" || SENT_NAMES[path] === "file" || path.includes("/.")) return [entry];
  return [entry, ...readdirSync(join(root, path)).sort().flatMap((name) => walk(root, `${path}/${name}`))];
};

type Sent = { folders: string[]; files: SentFile[]; others: string[] };

/** The folder's part to send, and the names left aside; or { error }. */
const readSent = (folder: string): Sent | { error: string } => {
  // resolve drops a trailing slash, which would make lstat follow a link.
  const root = resolve(folder);
  const refuse = (why: string) => ({ error: `${folder}: ${why}` });
  try {
    const stat = lstatSync(root, { throwIfNoEntry: false });
    if (stat === undefined) return refuse("no such folder");
    if (stat.isSymbolicLink()) return refuse("it is a link: give the folder itself");
    if (!stat.isDirectory()) return refuse("it is not a folder");
    const names = readdirSync(root).sort();
    const entries = names.filter((name) => Object.hasOwn(SENT_NAMES, name)).flatMap((name) => walk(root, name));
    const problem = sentFolderProblem(entries);
    if (problem) return refuse(problem);
    const read = entries.filter(({ type }) => type === "file").map(({ path }) => ({ path, text: readPlainFile(join(root, path), FILE_MAX) }));
    const unread = read.find(({ text }) => typeof text !== "string");
    if (unread) return refuse(`${unread.path} can't be read`);
    const files = read as SentFile[];
    const notText = files.map(sentTextProblem).find((found) => found !== null);
    if (notText) return refuse(notText);
    return { folders: entries.filter(({ type }) => type === "folder").map(({ path }) => path), files, others: names.filter((name) => !Object.hasOwn(SENT_NAMES, name) && !name.startsWith(".")) };
  } catch (error) {
    return refuse((error as Error).message);
  }
};

/**
 * CUT-R11: nbs director send. Options: dryRun (the check run in the VM, the changes listed, nothing installed); clock
 * (the host's time: the stamp of sent/<stamp>/); say and complain (one line each); vm: the VM's reads and its script's
 * run, for tests only. Starts no loop and stops none. Returns the exit status: 0 installed, or as sent already; 1
 * refused or failed (said).
 */
export const runDirectorSend = (config: object, project: Project, folder: string, { dryRun, clock, say, complain, vm = { observeDomain, vmAccess, runInVm } }: Options): number => {
  const name = vmName(project.name);
  const refuse = (why: string) => {
    complain(printable(`nbs director send: ${why}: nothing sent`));
    return 1;
  };
  const sent = readSent(folder);
  if ("error" in sent) return refuse(sent.error);
  const domain = vm.observeDomain(name);
  if (domain.domainError) return refuse(`${name}'s state can't be read (${domain.domainError})`);
  if (domain.domainState !== "running") return refuse(`${name} is not running: start it first (nbs start ${project.name})`);
  const access = vm.vmAccess(config, project);
  if (access.error) return refuse(`cannot reach ${name}: ${access.error}`);
  if (sent.others.length > 0) say(printable(`not sent, since a roadmap folder has no such name: ${sent.others.join(", ")}`));
  const payload = sentPayload(sent.folders, sent.files);
  const result = vm.runInVm(access, sendScript(project.name, payload, { stamp: runStamp(clock()), dryRun }), { input: payload });
  const report = sendReport(result, { vm: name, project: project.name, dryRun });
  for (const line of report.lines) (report.ok ? say : complain)(line);
  return report.ok ? 0 : 1;
};
