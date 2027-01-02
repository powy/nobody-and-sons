// RMT-R10: the icon of the interface on a phone's home screen, a factory seen from the front, drawn in code and written
// as a PNG with node:zlib alone. Pure; ops/draw-icons.mjs writes the files of ops/static/.
import { crc32, deflateSync } from "node:zlib";

type Color = readonly [red: number, green: number, blue: number];
const BACKGROUND: Color = [0x1f, 0x4e, 0x79];
const FACTORY: Color = [0xff, 0xff, 0xff];

/** The icon's sizes, in pixels: the two a browser asks for to install a page. */
export const ICON_SIZES = [192, 512];
/** The file of ops/static/ that holds the icon of this size. */
export const iconName = (size: number): string => `icon-${size}.png`;

const isWithin = (value: number, from: number, to: number): boolean => value >= from && value < to;

// The drawing, in parts of the icon's side, from the top left corner. It stays in the middle circle (80 % of the side),
// all that a phone may keep of the square.
const LEFT = 0.24;
const RIGHT = 0.76;
const ROOF_TEETH = 3;
const ROOF_TOP = 0.38;
const WALL_TOP = 0.5;
const GROUND = 0.72;

const isFactory = (x: number, y: number): boolean => {
  const isChimney = isWithin(x, 0.27, 0.35) && isWithin(y, 0.26, WALL_TOP);
  const isDoor = isWithin(x, 0.46, 0.54) && isWithin(y, 0.6, GROUND);
  // Each tooth of the roof goes up at its left side, then down to the wall's top.
  const acrossTooth = (((x - LEFT) / (RIGHT - LEFT)) * ROOF_TEETH) % 1;
  const isBuilding = isWithin(x, LEFT, RIGHT) && isWithin(y, ROOF_TOP + acrossTooth * (WALL_TOP - ROOF_TOP), GROUND);
  return isChimney || (isBuilding && !isDoor);
};

/** Each pixel is the mean of this many points a side: smooth edges. */
const POINTS = 4;
const pixelColor = (column: number, row: number, size: number): number[] => {
  const offsets = Array.from({ length: POINTS }, (_, index) => (index + 0.5) / POINTS);
  const inside = offsets.flatMap((down) => offsets.filter((across) => isFactory((column + across) / size, (row + down) / size))).length;
  const share = inside / POINTS ** 2;
  return BACKGROUND.map((channel, index) => Math.round(channel + (FACTORY[index] - channel) * share));
};

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const uint32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const chunk = (type: string, data: Buffer): Buffer => {
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  return Buffer.concat([uint32(data.length), typed, uint32(crc32(typed))]);
};

/** The icon as a PNG, `size` pixels a side, opaque. */
export const drawIcon = (size: number): Buffer => {
  const indexes = Array.from({ length: size }, (_, index) => index);
  // Each row starts with its filter: 0, none.
  const rows = indexes.map((row) => Buffer.from([0, ...indexes.flatMap((column) => pixelColor(column, row, size))]));
  // 8 bits a channel, RGB; then the only compression and filter methods there are, and no interlacing.
  const header = Buffer.concat([uint32(size), uint32(size), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
};
