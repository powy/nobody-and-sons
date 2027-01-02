#!/usr/bin/env node
// RMT-R10: writes the interface's icons, ops/static/icon-<size>.png, from their drawing (ops/lib/ui-icon.ts). They are
// committed: run this, in the checkout, only after a change of the drawing.
// Usage: node ops/draw-icons.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ICON_SIZES, drawIcon, iconName } from "./lib/ui-icon.ts";

for (const size of ICON_SIZES) {
  const path = fileURLToPath(new URL(`static/${iconName(size)}`, import.meta.url));
  writeFileSync(path, drawIcon(size));
  process.stdout.write(`${path}\n`);
}
