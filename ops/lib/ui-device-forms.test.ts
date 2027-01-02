// RMT-R7: the tokens of the forms a device gets: each made for one device and one form. No server, no file but the
// static ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceFormTokens, isDeviceForm } from "./ui-device-forms.ts";
import { renderHome } from "./ui.mjs";

const KEY = Buffer.alloc(32, 1);
const PHONE = "00112233";
const TABLET = "44556677";
type Fields = Record<string, string | undefined>;
const accepts = (fields: Fields, { key = KEY, device = PHONE } = {}) => isDeviceForm(key, device, fields);

const facts = {
  hostName: "box",
  memAvailableKiB: 1024 * 1024,
  factory: { baseImage: true },
  projects: ["shop", "blog"].map((name) => ({ name, github: `me/${name}`, memoryGiB: 4, domainState: "running", branches: [] })),
};
/** The fields of each form of a device's home page, as a browser sends them. */
const formsOf = (device: string): Fields[] => {
  const page = renderHome({ ...facts, formToken: deviceFormTokens(KEY, device) });
  return (page.match(/<form[\s\S]*?<\/form>/g) ?? []).map((form) => Object.fromEntries([...form.matchAll(/name="([^"]+)"(?: value="([^"]*)")?/g)].map(([, name, value]) => [name, value ?? "me/new-site"])));
};

test("RMT-R7: every form of a device's home page is accepted from that device, whatever address is typed in project init", () => {
  const forms = formsOf(PHONE);
  assert.deepEqual([...new Set(forms.map(({ action }) => action))].sort(), ["factory-update", "project-init", "project-update", "prune", "review-prepare", "review-prepare-all", "start", "stop"]);
  for (const form of forms) assert.equal(accepts(form), true, JSON.stringify(form));
  const init = forms.find(({ action }) => action === "project-init");
  assert.equal(accepts({ ...init, target: "you/another" }), true);
});

test("RMT-R7: a form's token is refused with every other form, from another device, and by a server started again", () => {
  const forms = formsOf(PHONE);
  assert.equal(new Set(forms.map(({ token }) => token)).size, forms.length, "one token a form");
  for (const form of forms) {
    assert.equal(accepts(form, { device: TABLET }), false, form.action);
    assert.equal(accepts(form, { key: Buffer.alloc(32, 2) }), false, form.action);
    for (const other of forms) if (other !== form) assert.equal(accepts({ ...other, token: form.token }), false, `${form.action} ${form.target} for ${other.action} ${other.target}`);
    assert.equal(accepts({ token: form.token, real: "r1" }), false, "no form of the home page starts a real run");
    assert.equal(accepts({ ...form, real: "r1" }), false);
  }
  const prune = forms.find(({ action }) => action === "prune");
  assert.equal(accepts({ ...prune, target: "shop" }), false, "a target the form doesn't have");
});

test("RMT-R7: a real run's form is accepted from its device, for that real run only", () => {
  const token = deviceFormTokens(KEY, PHONE)({ real: "r1" });
  assert.equal(accepts({ token, real: "r1" }), true);
  assert.equal(accepts({ token, real: "r1" }, { device: TABLET }), false);
  assert.equal(accepts({ token, real: "r2" }), false);
  assert.equal(accepts({ token, action: "stop", target: "shop" }), false);
});

test("RMT-R7: a form without its token, or with one that is none, is refused, never thrown", () => {
  const [{ token = "", ...form }] = formsOf(PHONE);
  assert.equal(accepts(form), false);
  for (const wrong of ["", "é", `${token}x`, token.slice(1), `${token.slice(0, -2)}--`]) assert.equal(accepts({ ...form, token: wrong }), false, wrong);
  for (const fields of [{}, { token }, { token, action: "__proto__" }, { token, action: "destroy", target: "shop" }]) assert.equal(accepts(fields), false, JSON.stringify(fields));
});
