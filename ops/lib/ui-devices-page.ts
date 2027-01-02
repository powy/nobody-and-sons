// RMT-R8: the page /devices: the paired devices, what they did, and the forms refused on the remote name. Pure but for
// the stylesheet's address (RMT-D18); ops/lib/ui-server.mjs reads what it shows.
import { latestActs, REFUSALS_SHOWN } from "./ui-audit.ts";
import type { ActLine, Parsed, RefusalLine } from "./ui-audit.ts";
import { minuteOf } from "./ui-devices.ts";
import type { Device } from "./ui-pairing.ts";
import { escapeHtml, page, problem, tableOfCards } from "./ui.mjs";

/** What a file holds, or why it can't be read. */
export type Read<Content> = ({ ok: true } & Content) | { ok: false; why: string };
/** running: the id of the act whose command runs now. */
export type DevicesFacts = { devices: Read<{ devices: Device[] }>; acts: Read<Parsed<ActLine>>; refusals: Read<Parsed<RefusalLine>>; running: string | undefined };

/** A stored time, in UTC, to the second. */
const secondOf = (time: string): string => new Date(time).toISOString().slice(0, 19).replace("T", " ");

const table = (headings: string[], rows: string[][]): string => tableOfCards(headings, rows.map((cells) => cells.map(escapeHtml)));
const failure = (why: string): string => `<p>${problem(why)}</p>`;
const unreadableNote = (count: number): string => (count > 0 ? failure(`${count} ${count === 1 ? "line" : "lines"} of this log can't be read`) : "");

const devicesPart = (read: DevicesFacts["devices"]): string => {
  if (!read.ok) return failure(read.why);
  if (read.devices.length === 0) return "<p>No device is paired.</p>";
  return table(
    ["Name", "Login", "Rights", "Paired on (UTC)", "Last seen (UTC)"],
    read.devices.map(({ name, login, rights, created, lastSeen }) => [name, login, rights, minuteOf(created), minuteOf(lastSeen)]),
  );
};

const actsPart = (read: DevicesFacts["acts"], running: string | undefined): string => {
  if (!read.ok) return failure(read.why);
  const acts = latestActs(read.lines, running);
  const shown = acts.length === 0
    ? "<p>No act yet.</p>"
    : table(["Asked", "When (UTC)", "Device", "Login", "Project", "Result"], acts.map(({ what, time, device, login, project, result }) => [what, secondOf(time), device, login, project ?? "none", result]));
  return `${unreadableNote(read.unreadable)}${shown}`;
};

const refusalText = (line: RefusalLine): string =>
  "count" in line
    ? `${secondOf(line.time)}: ${line.count} more in the minute before`
    : `${secondOf(line.time)}: ${line.login}, ${line.device === null ? "no known device" : `device ${line.device}`}, address ${line.route}`;

const refusalsPart = (read: DevicesFacts["refusals"]): string => {
  if (!read.ok) return failure(read.why);
  const latest = read.lines.slice(-REFUSALS_SHOWN).reverse();
  const shown = latest.length === 0 ? "<p>No refusal.</p>" : `<ul>${latest.map((line) => `<li>${escapeHtml(refusalText(line))}</li>`).join("")}</ul>`;
  return `${unreadableNote(read.unreadable)}${shown}`;
};

/** The whole page /devices: the devices, the latest acts, the latest refusals. All it shows is made safe for HTML; it holds no form. */
export const devicesPage = ({ devices, acts, refusals, running }: DevicesFacts): string =>
  page(
    "nbs: devices",
    [
      '<p><a href="/">Back</a></p>',
      "<h1>Paired devices</h1>",
      devicesPart(devices),
      "<h2>What they did</h2>",
      actsPart(acts, running),
      "<h2>Refused forms (UTC)</h2>",
      refusalsPart(refusals),
    ].join("\n"),
  );
