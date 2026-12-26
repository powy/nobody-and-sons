// FLW-D15, FLW-D24: the director's resolutions the timer sent to GitHub: the line said, what is kept of each in the
// user's workspace, and the review report's lines, so the user reads them after the fact. Pure; the file is read and
// written by resolutions-sent-io.ts. A file's name is text the VM wrote: always one line, never Markdown.
import { short } from "./pr-follow-plan.mjs";
import { isOid } from "./pr-plan.mjs";
import { oneLine } from "./review-report-plan.mjs";
import { LIST_MAX, isObject, untrusted } from "./review-plan.ts";

/** One resolution sent: `files`, the first conflicting files; `fileCount`, how many there were. */
export type SentResolution = { branch: string; tip: string; files: string[]; fileCount: number; at: string };

/** The files kept per resolution, and the resolutions kept (the newest): the file never grows without end. */
export const FILES_KEPT = 20;
export const SENT_KEPT = 200;

const NAME_MAX = 300;

const cutName = (file: string): string => {
  const characters = [...file];
  return characters.length > NAME_MAX ? `${characters.slice(0, NAME_MAX).join("")}…` : file;
};

/** A file's name as the timer's log shows it: one line, cut at NAME_MAX characters. */
export const shownFile = (file: string): string => oneLine(cutName(file));

const andMore = (count: number): string => (count > 0 ? ` and ${count} more` : "");

/** What is kept of a resolution just pushed; `files` are all its conflicting files, each name kept cut. */
export const sentEntry = ({ branch, tip, files, at }: { branch: string; tip: string; files: string[]; at: string }): SentResolution => ({ branch, tip, files: files.slice(0, FILES_KEPT).map(cutName), fileCount: files.length, at });

/** The list with one more resolution, the oldest dropped past SENT_KEPT. */
export const withSent = (sent: SentResolution[], entry: SentResolution): SentResolution[] => [...sent, entry].slice(-SENT_KEPT);

const isSent = (value: unknown): value is SentResolution =>
  isObject(value) &&
  typeof value.branch === "string" &&
  isOid(value.tip) &&
  Array.isArray(value.files) &&
  value.files.every((file) => typeof file === "string") &&
  Number.isInteger(value.fileCount) &&
  typeof value.at === "string";

/** The kept list from its text; null when it isn't one. */
export const parseSent = (text: string): SentResolution[] | null => {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every(isSent) ? value : null;
  } catch {
    return null;
  }
};

/** FLW-D15: the timer's line for a resolution it pushed. */
export const resolutionSentLine = (project: string, { branch, tip, files }: { branch: string; tip: string; files: string[] }): string =>
  `${project}: resolution sent: ${branch} ${short(tip)}, conflicts in ${files.slice(0, FILES_KEPT).map(shownFile).join(", ")}${andMore(files.length - FILES_KEPT)}`;

const keyOf = ({ branch, tip }: SentResolution): string => `${branch} ${tip}`;
const unlisted = (sent: SentResolution[], listed: string[] | null): SentResolution[] => sent.filter((entry) => !(listed ?? []).includes(keyOf(entry)));

/** The report's lines for the resolutions no earlier report listed (`listed`: their keys), oldest first. */
export const resolutionLines = (sent: SentResolution[], listed: string[] | null): string[] =>
  unlisted(sent, listed).map(
    ({ branch, tip, files, fileCount, at }) => `- ${untrusted(branch)} ${short(tip)}, sent ${untrusted(at)}: conflicts in ${files.map((file) => untrusted(file)).join(", ")}${andMore(fileCount - files.length)}`,
  );

/**
 * The keys to remember once a report is written: those listed before and still kept, and those it shows (the first
 * LIST_MAX, as `capped` cuts its section): one cut off is listed by the next report.
 */
export const listedResolutionKeys = (sent: SentResolution[], listed: string[] | null): string[] => {
  const kept = new Set(sent.map(keyOf));
  return [...(listed ?? []).filter((key) => kept.has(key)), ...unlisted(sent, listed).slice(0, LIST_MAX).map(keyOf)];
};
