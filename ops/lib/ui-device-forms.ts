// RMT-R7: the tokens of the forms a paired device gets, each made for that device and that form. Nothing is kept of
// them: the server makes a token again to check it, with a key of its own.
import { createHmac } from "node:crypto";
import { hasTypedTarget } from "./ui-actions.mjs";
import { sameSecret } from "./ui.mjs";

/** What tells one form of the pages from another: its action and the project it names, or the real run it starts. */
export type Form = { action?: string; target?: string; real?: string };

/** The token of each form in a device's pages. */
export const deviceFormTokens =
  (key: Uint8Array, device: string) =>
  ({ action, target, real }: Form): string =>
    createHmac("sha256", key).update(JSON.stringify([device, action ?? null, target ?? null, real ?? null])).digest("base64url");

/** Whether the fields sent hold the token made for this device and this very form. */
export const isDeviceForm = (key: Uint8Array, device: string, { token, action, target, real }: Form & { token?: string }): boolean =>
  // A target typed by the user isn't part of the form: uiAction checks it.
  sameSecret(token, deviceFormTokens(key, device)({ action, target: hasTypedTarget(action) ? undefined : target, real }));
