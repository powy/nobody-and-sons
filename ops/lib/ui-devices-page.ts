// RMT-R8: the page /devices: the paired devices, what they did, and the forms refused on the remote name.
import type { ActLine, Parsed, RefusalLine } from "./ui-audit.ts";
import type { Device } from "./ui-pairing.ts";

/** What a file holds, or why it can't be read. */
export type Read<Content> = ({ ok: true } & Content) | { ok: false; why: string };
/** running: the id of the act whose command runs now. */
export type DevicesFacts = { devices: Read<{ devices: Device[] }>; acts: Read<Parsed<ActLine>>; refusals: Read<Parsed<RefusalLine>>; running: string | undefined };

export const devicesPage = (_facts: DevicesFacts): string => "";
