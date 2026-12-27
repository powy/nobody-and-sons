// CUT-S2: nbs director send, a roadmap folder installed in the director's folder once the VM's check accepts it (spec
// docs/specs/CUT-cut-and-review-once.md, CUT-R11, contract "nbs director send"). Pure: what may be sent, how it
// travels, the script run in the VM, what is said.
import { createHash } from "node:crypto";
import { directorFolder } from "./director-goals.mjs";
import { printable } from "./pr-plan.mjs";
import { shellQuote } from "./provision-vm-plan.mjs";

/** An entry of the sent folder, by its path inside it. `size` in bytes, for a file. */
export type SentEntry = { path: string; type: "file" | "folder" | "link" | "other"; size: number };
export type SentFile = { path: string; text: string };

/** The names taken from the folder, and what each must be; anything else in it stays where it is. */
export const SENT_NAMES: Record<string, "file" | "folder"> = { "roadmap.md": "file", "goals.md": "file", "settings.json": "file", cuts: "folder", briefs: "folder" };

/** The largest file, and the largest folder, in bytes. */
export const FILE_MAX = 256 * 1024;
export const FOLDER_MAX = 2 * 1024 * 1024;

// A name goes through lines of text, here and in the VM; U+FFFD stands for bytes that weren't UTF-8.
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029\ufffd]/u;

const entryProblem = ({ path, type, size }: SentEntry): string | null => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (type === "link") return `${path} is a link: only files and folders are sent`;
  if (name.startsWith(".")) return `${path} starts with a dot`;
  if (NOT_ONE_LINE.test(name)) return `the name of ${path} can't be written as one line of UTF-8 text`;
  // Only the names of the folder itself have a type to respect; below them, a file or a folder.
  const wanted = SENT_NAMES[path];
  if (wanted === "folder" && type !== "folder") return `${path} is not a folder`;
  if (type === "other" || (wanted === "file" && type !== "file")) return `${path} is not a regular file`;
  return size > FILE_MAX ? `${path} is over 256 KiB` : null;
};

/** Why a folder of these entries can't be sent, or null. Nothing was read yet: a link is refused, never followed. */
export const sentFolderProblem = (entries: SentEntry[]): string | null => {
  if (entries.length === 0) return `it holds none of ${Object.keys(SENT_NAMES).join(", ")}`;
  const problem = entries.map(entryProblem).find((found) => found !== null);
  if (problem) return problem;
  return entries.reduce((total, { size }) => total + size, 0) > FOLDER_MAX ? "it is over 2 MiB in all" : null;
};

/** Why a file's text can't be sent, or null. */
export const sentTextProblem = ({ path, text }: SentFile): string | null => {
  if (text.includes("\ufffd")) return `${path} is not UTF-8 text (or holds the character U+FFFD, which stands for bytes that aren't)`;
  return text.includes("\0") ? `${path} is not a text file` : null;
};

const base64 = (text: string) => Buffer.from(text).toString("base64");

/** What the script reads on its standard input: a line for each folder (an empty cuts/ counts, CUT-Q18), then each file. */
export const sentPayload = (folders: string[], files: SentFile[]) =>
  [...folders.map((path) => `folder ${base64(path)}\n`), ...files.map(({ path, text }) => `file ${base64(path)} ${base64(text)}\n`)].join("");

// The script's exit statuses that say why it stopped with nothing installed, and the one that stopped before roadmap.md.
const NO_FOLDER = 3;
const NOT_WHOLE = 4;
const REFUSED = 5;
const STAMP_TAKEN = 6;
const IN_THE_WAY = 7;
const REFUSED_LATE = 8;

// Where the image and provision-vm install the launcher (VM_LAYER, base-image-content.mjs).
const LAUNCHER = "/usr/local/bin/nbs-director";
const SUCCESS_LINE = "^roadmap folder checked: items [0-9]+, chains [0-9]+, stop lines [0-9]+$";

/**
 * CUT-R11: the script run as agent in the VM, the payload on its standard input: it unpacks the payload in a scratch
 * folder, runs the VM's check on it, then lists what would change (dry run) or installs it, roadmap.md last. Each file
 * is copied to sent/<stamp>/, then replaced by a rename: the loop, which may be running (CUT-Q8), never finds one
 * missing or half-written. What it does is said in lines starting with `nbs-send`, read by sendReport.
 */
export const sendScript = (project: string, payload: string, { stamp, dryRun }: { stamp: string; dryRun: boolean }) => {
  const install = [
    `kept=$folder/sent/${stamp}`,
    `if [ -e "$kept" ] || [ -L "$kept" ]; then exit ${STAMP_TAKEN}; fi`,
    "nbs_keep() {",
    '  [ -e "$folder/$1" ] || [ -L "$folder/$1" ] || return 0',
    `  if [ ! -d "$kept" ]; then mkdir -p "$kept" && nbs_say kept sent/${stamp} || return 1; fi`,
    '  mkdir -p "$(dirname "$kept/$1")" && cp -a "$folder/$1" "$kept/$1"',
    "}",
    // The scratch folder is in the director's folder, so on its filesystem: mv is a rename.
    "nbs_put() {",
    '  nbs_keep "$1" && mkdir -p "$(dirname "$folder/$1")" && cp "$new/$1" "$scratch/whole" && mv -fT "$scratch/whole" "$folder/$1" && nbs_say installed "$1"',
    "}",
    'for path in "${changed[@]}"; do',
    '  if [ "$path" != roadmap.md ]; then nbs_put "$path" || exit 1; fi',
    "done",
    'for path in "${dropped[@]}"; do',
    '  nbs_keep "$path" && rm -f "$folder/$path" && nbs_say dropped "$path" || exit 1',
    "done",
    // A subfolder of cuts/ left empty: the check would refuse it as a file it can't read.
    'if [ "${#dropped[@]}" -gt 0 ]; then find "$folder/cuts" -mindepth 1 -type d -empty -delete; fi',
    'if [ "$roadmap" = yes ]; then',
    // An item may have started since the first check.
    `  nbs_check || exit ${REFUSED_LATE}`,
    "  nbs_put roadmap.md || exit 1",
    "fi",
  ];
  const list = [
    'for path in "${changed[@]}"; do',
    '  before=$folder/$path; [ -e "$before" ] || before=/dev/null',
    '  diff -a "$before" "$new/$path" > "$scratch/diff"',
    `  nbs_say change "+$(grep -ac '^>' "$scratch/diff") -$(grep -ac '^<' "$scratch/diff") $path"`,
    "done",
    'for path in "${dropped[@]}"; do',
    `  nbs_say remove "+0 -$(grep -ac '' "$folder/$path") $path"`,
    "done",
  ];
  return [
    // Run in the VM's login shell: whatever the dotfiles set is undone, as nbs correct's script does.
    "set +e +u +f +C",
    "unalias -a 2>/dev/null",
    "unset -f base64 cat cd cmp cp diff dirname exit find grep mapfile mkdir mktemp mv printf read rm sed sha256sum sort trap umask true test [ 2>/dev/null",
    "IFS=$' \\t\\n'",
    `folder=${directorFolder(project)}`,
    // The input is read whole whatever comes: ssh would otherwise fail on the write, not with this script's status.
    `if [ ! -d "$folder" ]; then cat > /dev/null; exit ${NO_FOLDER}; fi`,
    "umask 077",
    // An .nbs- name: never committed by the loop, nor taken for a change from outside.
    'scratch=$(mktemp -d "$folder/.nbs-send.XXXXXX") || exit 1',
    `trap 'rm -rf "$scratch"' EXIT`,
    "new=$scratch/new",
    'mkdir "$new" && cat > "$scratch/payload" || exit 1',
    `[ "$(sha256sum < "$scratch/payload")" = '${createHash("sha256").update(payload).digest("hex")}  -' ] || exit ${NOT_WHOLE}`,
    "while read -r kind name content; do",
    '  path=$(printf %s "$name" | base64 -d) || exit 1',
    '  if [ "$kind" = folder ]; then',
    '    mkdir -p "$new/$path" || exit 1',
    "  else",
    `    mkdir -p "$(dirname "$new/$path")" && printf %s "$content" | base64 -d > "$new/$path" || exit 1`,
    "  fi",
    'done < "$scratch/payload"',
    // On a line of its own, whatever a dotfile printed before.
    "printf '\\n'",
    `nbs_say() { printf 'nbs-send %s %s\\n' "$1" "$2"; }`,
    'for name in cuts briefs sent; do',
    `  if [ -L "$folder/$name" ]; then nbs_say problem "$name is a link in the director's folder"; exit ${IN_THE_WAY}; fi`,
    "done",
    // An old launcher takes `check` for a project: only the check's own success line counts.
    "nbs_check() {",
    `  if ${LAUNCHER} check "$new" --against ${project} > "$scratch/said" 2> "$scratch/problems" < /dev/null && grep -qE ${shellQuote(SUCCESS_LINE)} "$scratch/said"; then return 0; fi`,
    `  sed 's/^/nbs-send problem /' "$scratch/said" "$scratch/problems"`,
    "  return 1",
    "}",
    // Whether something there stops the path from being written: a folder of its name, or, among the folders it goes
    // through, a file or a link (never written through: it may lead out of the director's folder).
    "nbs_blocked() {",
    '  [ -d "$folder/$1" ] && return 0',
    "  local at=$folder rest=$1",
    '  while [ "${rest#*/}" != "$rest" ]; do',
    "    at=$at/${rest%%/*}; rest=${rest#*/}",
    '    if [ -L "$at" ] || { [ -e "$at" ] && [ ! -d "$at" ]; }; then return 0; fi',
    "  done",
    "  return 1",
    "}",
    `nbs_check || exit ${REFUSED}`,
    "changed=(); dropped=(); roadmap=no",
    `mapfile -d '' -t files < <(cd "$new" && find . -type f -printf '%P\\0' | sort -z)`,
    'for path in "${files[@]}"; do',
    '  if cmp -s "$folder/$path" "$new/$path"; then continue; fi',
    `  if nbs_blocked "$path"; then nbs_say problem "$path: a link, or a file and a folder of the same name, is in the way there"; exit ${IN_THE_WAY}; fi`,
    '  changed+=("$path")',
    '  if [ "$path" = roadmap.md ]; then roadmap=yes; fi',
    "done",
    // CUT-Q18: a sent cuts/ replaces the whole folder.
    'if [ -d "$new/cuts" ] && [ -d "$folder/cuts" ]; then',
    `  mapfile -d '' -t old < <(cd "$folder" && find cuts -mindepth 1 ! -type d -print0 | sort -z)`,
    `  for path in "\${old[@]}"; do [ -e "$new/$path" ] || dropped+=("$path"); done`,
    "fi",
    ...(dryRun ? list : ['if [ "$((${#changed[@]} + ${#dropped[@]}))" -gt 0 ]; then', ...install, "fi"]),
    `sed 's/^/nbs-send said /' "$scratch/said"`,
    "nbs_say end",
  ].join("\n");
};

const linesOf = (stdout: string, kind: string) => stdout.split("\n").filter((line) => line.startsWith(`nbs-send ${kind} `)).map((line) => line.slice(`nbs-send ${kind} `.length));

/** The script's result as runInVm gives it. */
export type SendResult = { ok: boolean; stdout: string; error?: string; status?: number | null };

/** The statuses that stopped the script before it installed anything, each with why. */
const nothingInstalled = (vm: string, project: string): Record<number, string> => ({
  [NO_FOLDER]: `${vm} has no director's folder for ${project} (nbs project update ${project} makes it)`,
  [NOT_WHOLE]: `the folder did not arrive whole in ${vm} (a dotfile that reads its input?)`,
  [REFUSED]: `the check in ${vm} did not accept the folder`,
  [STAMP_TAKEN]: "sent/ already holds a folder of this very second: run it again",
  [IN_THE_WAY]: `the director's folder in ${vm} can't take it`,
});

/** CUT-R11: what is said once the script ran, printable: the lines for the user, and whether they are a failure. */
export const sendReport = ({ ok, stdout, error, status }: SendResult, { vm, project, dryRun }: { vm: string; project: string; dryRun: boolean }): { ok: boolean; lines: string[] } => {
  const lines = (kind: string) => linesOf(stdout, kind);
  const kept = lines("kept").map((folder) => `what they replaced is in ${folder}/ of the director's folder`);
  const done = [...lines("installed").map((path) => `installed ${path}`), ...lines("dropped").map((path) => `removed ${path}`)];
  const report = (isOk: boolean, said: string[]) => ({ ok: isOk, lines: said.map(printable) });
  const failure = (why: string, state: string[]) => report(false, [...lines("problem"), `nbs director send: ${why}: ${state.join("; ")}`]);
  if (ok && lines("end").length > 0) {
    const said = lines("said").map((line) => `  ${line}`);
    const changes = [...lines("change"), ...lines("remove").map((line) => `${line} (removed)`)].map((line) => line.replace(/^(\+\d+ -\d+) (.*)$/, "  $2: $1"));
    if (dryRun) return report(true, [`(dry run) ${vm} accepts the folder; ${changes.length > 0 ? "it would change, in lines:" : "nothing to change"}`, ...changes, ...said]);
    if (done.length === 0) return report(true, [...said, `${vm} accepts the folder; the director's holds it already: nothing to change`]);
    return report(true, [`sent to the director of ${project} in ${vm}, which reads it at its next step:`, ...done.map((line) => `  ${line}`), ...kept.map((line) => `  ${line}`), ...said]);
  }
  const reason = status === null || status === undefined ? undefined : nothingInstalled(vm, project)[status];
  if (reason !== undefined) return failure(reason, ["nothing installed"]);
  if (dryRun) return failure(`the dry run in ${vm} failed (${error ?? "its script didn't reach its end"})`, ["nothing changed"]);
  if (status === REFUSED_LATE) return failure(`the check just before roadmap.md did not accept it any more, so roadmap.md was not installed`, done.length > 0 ? [...done, ...kept] : ["nothing installed"]);
  // The connection may have dropped in the middle: only what was said is known.
  return failure(`the install in ${vm} failed (${error ?? "its script didn't reach its end"})`, [...(done.length > 0 ? done : ["no file is known to be installed"]), ...kept, "more may be there: run it again, a file already as sent is left as it is"]);
};
