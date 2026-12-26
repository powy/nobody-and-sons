// REV-R6, REV-D16: nbs director approve-spec, the user's approval of a spec before its merge, as lines of the
// director's folder's approved-specs (spec docs/specs/REV-continuous-review.md). Pure: the specs of a branch, the
// question, the script run in the VM, what is said.
import { directorFolder } from "./director-goals.mjs";
import { oneLine } from "./review-report-plan.mjs";

/** One version of a spec: its blob id and its path. */
export type Approval = { blob: string; path: string };
/** A path a branch changes: git's status letter, and the mode and blob id at the branch's tip. */
export type Change = Approval & { status: string; mode: string };

// As the loop reads a line (isSpec and parseApprovedSpecs in skills/director/lib/stack.mjs, which ops/ can't import):
// a unit test compares the two.
const isSpec = (path: string) => path.startsWith("docs/specs/") && path.endsWith(".md") && !path.endsWith("/_template.md");
// A control character or a line separator would cut the line; U+FFFD stands for bytes that weren't UTF-8.
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029\ufffd]/u;
// A symbolic link or a submodule: its id names no text the user read.
const NOT_A_FILE = ["120000", "160000"];

/** REV-R6: an approval as its line of approved-specs, without the line break. */
export const approvalLine = ({ blob, path }: Approval) => `${blob} ${path}`;

/** `git diff --raw -z --no-abbrev --no-renames` output, one change a path. */
export const parseRawDiff = (text: string): Change[] => {
  const fields = text.split("\0").filter(Boolean);
  return fields.flatMap((field, index) => {
    if (index % 2 === 1) return [];
    const [, mode, , blob, status] = field.split(" ");
    return [{ status, mode, blob, path: fields[index + 1] }];
  });
};

/**
 * REV-R6, REV-D16: the approvals a branch gives, from what it changes against main (parseRawDiff): each spec it adds or
 * changes, at its blob; or {error}: it changes something outside docs/ (a slice, not a spec's branch), it holds no
 * spec, or a spec is no regular file, or has a name that can't be written as one line.
 */
export const specApprovals = (branch: string, changes: Change[]): { approvals: Approval[]; error?: undefined } | { error: string } => {
  const outside = changes.map(({ path }) => path).filter((path) => !path.startsWith("docs/"));
  if (outside.length) {
    const more = outside.length > 1 ? ` (and ${outside.length - 1} more)` : "";
    return { error: `${branch} changes ${oneLine(outside[0])}, outside docs/${more}: only a branch of documents is approved` };
  }
  const specs = changes.filter(({ status, path }) => status !== "D" && isSpec(path));
  if (!specs.length) return { error: `${branch} adds or changes no spec under docs/specs/ that main doesn't have` };
  const notFile = specs.find(({ mode }) => NOT_A_FILE.includes(mode));
  if (notFile) return { error: `${oneLine(notFile.path)} is not a regular file: its id names no version of a text` };
  const unwritable = specs.find(({ path }) => NOT_ONE_LINE.test(path));
  if (unwritable) return { error: `the name of ${oneLine(unwritable.path)} can't be written as one line of approved-specs` };
  return { approvals: specs.map(({ blob, path }) => ({ blob, path })) };
};

/** REV-D16: the lines shown before the one question, the question last. */
export const approvalQuestion = (project: string, branch: string, commit: string, approvals: Approval[]) => [
  `nbs director approve-spec ${project}: ${branch} at ${commit}:`,
  ...approvals.map((approval) => `  ${approvalLine(approval)}`),
  "The director may then start the items stacked on it before its merge. A spec changed later waits again.",
  `Approve ${approvals.length === 1 ? "this spec at this version" : `these ${approvals.length} specs at these versions`}, yes or no?`,
];

/** REV-D16: said when there is no terminal to ask on. */
export const NO_TERMINAL = "nbs director approve-spec asks its approval on a terminal: none here, so nothing was approved";

/** Exit status of the write script when the VM has no director's folder for the project. */
export const NO_FOLDER = 3;

/**
 * REV-R6, REV-D16: the shell script run as agent in the VM: appends to approved-specs each line it doesn't hold yet
 * (made private if absent), then prints how many it added, its last words: without them it didn't reach its end. Safe to run again.
 */
export const writeApprovalsScript = (project: string, approvals: Approval[]) => {
  const folder = directorFolder(project);
  return [
    // Run in the VM's login shell: whatever the dotfiles set is undone, as nbs correct's script does.
    "set +e +C",
    "unalias -a 2>/dev/null",
    "unset -f base64 exit grep printf return tail umask true test [ 2>/dev/null",
    `[ -d ${folder} ] || exit ${NO_FOLDER}`,
    "umask 077",
    `list=${folder}/approved-specs`,
    "added=0",
    "nbs_approve() {",
    '  grep -qxF -e "$1" "$list" 2>/dev/null && return 0',
    // A last line without its line break (a hand edit) is ended first, or the two would be one malformed line.
    `  if [ -s "$list" ] && [ -n "$(tail -c 1 "$list")" ]; then printf '\\n' >> "$list" || exit 1; fi`,
    `  printf '%s\\n' "$1" >> "$list" || exit 1`,
    "  added=$((added + 1))",
    "}",
    ...approvals.flatMap((approval) => [
      `line=$(printf %s ${Buffer.from(approvalLine(approval)).toString("base64")} | base64 -d) && [ -n "$line" ] || exit 1`,
      'nbs_approve "$line"',
    ]),
    // On a line of its own, whatever a dotfile printed before.
    `printf '\\nnbs-approved-specs %s\\n' "$added"`,
  ].join("\n");
};

/** REV-R6: what is said once written, from the script's output and the number of approvals asked; null when it didn't reach its end. */
export const approvalsWritten = (stdout: string, asked: number): string | null => {
  const count = [...stdout.matchAll(/^nbs-approved-specs (\d+)$/gm)].at(-1)?.[1];
  if (count === undefined) return null;
  const added = Number(count);
  if (added === 0) return "already there: nothing written to approved-specs";
  const present = asked - added;
  return `approved: ${added} line${added === 1 ? "" : "s"} added to approved-specs${present ? `, ${present} already there` : ""}; the director reads it when it looks for its next item`;
};
