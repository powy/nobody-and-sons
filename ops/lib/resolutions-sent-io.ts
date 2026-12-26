// FLW-D24: <workspace>/resolutions-sent.json, written by the sync timer's follow under the sync's lock, read by the
// review report. Both run as the user.
import { renameSync, writeFileSync } from "node:fs";
import { readPlainFile } from "./host.mjs";
import { parseSent, withSent } from "./resolutions-sent.ts";
import type { SentResolution } from "./resolutions-sent.ts";

const SENT_MAX = 32 * 1024 * 1024;
const sentFile = (paths: { workspace: string }): string => `${paths.workspace}/resolutions-sent.json`;

/** The resolutions kept, none when there is no file; `error` when the file can't be read as a list. */
export const readSent = (paths: { workspace: string }): { sent: SentResolution[]; error?: string } => {
  const text = readPlainFile(sentFile(paths), SENT_MAX);
  if (text === null) return { sent: [] };
  const sent = typeof text === "string" ? parseSent(text) : null;
  return sent ? { sent } : { sent: [], error: `${sentFile(paths)} can't be read: the resolutions sent are not listed` };
};

/**
 * One resolution added, the file written whole then renamed; null, or what to tell the user when the file there
 * couldn't be read: it is kept aside and a new list started. Throws when the file can't be written.
 */
export const noteSent = (paths: { workspace: string }, entry: SentResolution): string | null => {
  const file = sentFile(paths);
  const { sent, error } = readSent(paths);
  const aside = `${file}.unread-${entry.at.replace(/[:.]/g, "")}`;
  // Written before the old one is moved: a full disk leaves it in place, where the report still says it can't be read.
  writeFileSync(`${file}.tmp`, `${JSON.stringify(withSent(sent, entry), null, 2)}\n`);
  if (error) renameSync(file, aside);
  renameSync(`${file}.tmp`, file);
  return error ? `${file} couldn't be read: kept as ${aside}; those in it no report had listed yet will be in none` : null;
};
