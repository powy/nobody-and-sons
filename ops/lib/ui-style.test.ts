// RMT-R9: what the stylesheet (ops/static/ui.css) promises on a phone, read from its rules: the cards of a narrow
// screen, the height of what is touched, and the contrast of its colors, light and dark. The look itself is seen by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Rule = { media: string | null; selectors: string[]; declarations: Map<string, string> };

const css = readFileSync(new URL("../static/ui.css", import.meta.url), "utf8").replace(/\/\*.*?\*\//gs, "");

const declarationsOf = (body: string): Map<string, string> =>
  new Map(
    body
      .split(";")
      .filter((line) => line.includes(":"))
      .map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]),
  );

const rulesOf = (text: string, media: string | null): Rule[] =>
  [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    media,
    selectors: selectors.split(",").map((selector) => selector.trim()),
    declarations: declarationsOf(body),
  }));

const MEDIA = /@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g;
const rules: Rule[] = [...rulesOf(css.replace(MEDIA, ""), null), ...[...css.matchAll(MEDIA)].flatMap(([, media, body]) => rulesOf(body, media.trim()))];

const NARROW = "(width < 700px)";
/** What a selector gets from the rules of one media (null: every screen), the last one winning. */
const styleOf = (selector: string, media: string | null = null): Record<string, string> =>
  Object.fromEntries(rules.filter((rule) => rule.media === media && rule.selectors.includes(selector)).flatMap((rule) => [...rule.declarations]));

const usedIn = (property: string): string[] => [...new Set(rules.flatMap((rule) => rule.declarations.get(property) ?? []))];

/** Red, green and blue of #rrggbb, from 0 to 1. */
const channelsOf = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const linearOf = (channel: number): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
/** WCAG 2 relative luminance of #rrggbb, then the contrast of two colors. */
const luminance = (hex: string): number => {
  const [red, green, blue] = channelsOf(hex).map(linearOf);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (one: string, other: string): number => {
  const [lower, higher] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (higher + 0.05) / (lower + 0.05);
};

/** The two values, light then dark, of a color given as var(--name). */
const lightAndDark = (value: string): string[] => {
  const name = value.match(/^var\((--[a-z-]+)\)$/)?.[1];
  assert.ok(name, `${value}: a color is named once, in :root`);
  const both = styleOf(":root")[name]?.match(/^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/);
  assert.ok(both, `${name} has a light and a dark value`);
  return [both[1], both[2]];
};

test("RMT-R9: under 700 px each table row is a card, its headings shown in its cells", () => {
  for (const part of ["table", "tbody", "tr", "td"]) assert.equal(styleOf(part, NARROW).display, "block", part);
  assert.equal(styleOf("thead", NARROW).display, "none");
  assert.match(styleOf("td[data-label]::before", NARROW).content ?? "", /^attr\(data-label\)/);
});

test("RMT-R9: nothing is wider than a narrow screen: long words break, output wraps, a field shrinks, no width is fixed", () => {
  assert.equal(styleOf("body", NARROW)["overflow-wrap"], "anywhere");
  assert.equal(styleOf("pre")["white-space"], "pre-wrap");
  assert.equal(styleOf("input")["max-width"], "100%");
  assert.equal(styleOf("input")["box-sizing"], "border-box");
  for (const property of ["width", "min-width", "flex-basis"]) assert.deepEqual(usedIn(property), [], property);
  assert.deepEqual(usedIn("white-space"), ["pre-wrap"]);
});

test("RMT-R9: every link, button and field is at least 44 px high", () => {
  for (const touched of ["a", "button", "input"]) assert.equal(styleOf(touched)["min-height"], "44px", touched);
  // A height has no effect on an inline element, what a link is unless told otherwise.
  assert.equal(styleOf("a").display, "inline-flex");
  assert.deepEqual(usedIn("min-height"), ["44px"], "no screen gets less");
  for (const property of ["height", "max-height"]) assert.deepEqual(usedIn(property), [], property);
  const targetsLink = (selector: string): boolean => /(^|[\s>+~])a(?![\w-])/.test(selector);
  for (const { selectors, declarations } of rules.filter((rule) => rule.selectors.some(targetsLink))) {
    assert.equal(declarations.get("display") ?? "inline-flex", "inline-flex", selectors.join(", "));
  }
});

test("RMT-R9: the pages follow the device's light or dark setting, each color named once with its two values", () => {
  assert.equal(styleOf(":root")["color-scheme"], "light dark");
  const outsideRoot = rules.filter(({ selectors }) => !selectors.includes(":root")).flatMap(({ declarations }) => [...declarations.values()]);
  for (const value of outsideRoot) assert.doesNotMatch(value, /#[0-9a-f]{3}|\b(rgb|hsl|light-dark)\(/i);
  for (const painted of ["body", "button", "input"]) {
    assert.ok(styleOf(painted).color, painted);
    assert.ok(styleOf(painted).background, painted);
  }
  for (const text of ["a", ".problem", "::placeholder"]) assert.ok(styleOf(text).color, text);
  // Contrast is the same when a pair is swapped: only this says which value is the light page's.
  for (const background of usedIn("background")) {
    const [light, dark] = lightAndDark(background);
    assert.ok(luminance(light) > luminance(dark), background);
  }
});

test("RMT-R9: every text color has a contrast of at least 4.5 to 1 on every background, light and dark", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(1), "21.0");
  assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48");
  assert.deepEqual(usedIn("background-color"), []);
  assert.deepEqual(usedIn("opacity"), ["1"]);
  assert.equal(styleOf("::placeholder").opacity, "1");
  const [texts, backgrounds] = [usedIn("color"), usedIn("background")];
  assert.ok(texts.length >= 3 && backgrounds.length >= 2);
  for (const text of texts) {
    for (const background of backgrounds) {
      const [onLight, onDark] = lightAndDark(text).map((color, index) => contrast(color, lightAndDark(background)[index]));
      assert.ok(onLight >= 4.5, `${text} on ${background}, light: ${onLight.toFixed(2)}`);
      assert.ok(onDark >= 4.5, `${text} on ${background}, dark: ${onDark.toFixed(2)}`);
    }
  }
});
