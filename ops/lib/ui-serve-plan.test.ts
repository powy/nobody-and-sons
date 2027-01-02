// RMT-R3: what nbs ui serve would do, from the texts Tailscale's own commands print; nothing here runs tailscale.
// The texts follow the source of Tailscale 1.107 (ipnstate.Status, ipn.ServeConfig, ipn.Prefs), cut to what is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { offPlan, setUpPlan } from "./ui-serve-plan.ts";
import type { ServePlan, TailscaleAnswers } from "./ui-serve-plan.ts";

const NAME = "box.tail1234.ts.net";
const TARGET = "http://127.8.7.38:8738";
const ON = ["serve", "--bg", "--https=443", TARGET];
const OFF = ["serve", "--https=443", "--set-path=/", "off"];

const ok = (value: unknown) => ({ ok: true as const, text: JSON.stringify(value, null, 2) });
const failed = (why: string) => ({ ok: false as const, why });
const status = (fields: object = {}) => ({ Version: "1.107.0", BackendState: "Running", Self: { DNSName: `${NAME}.`, HostName: "box" }, Peer: {}, ...fields });
const web = (handlers: object, { name = NAME, port = 443 } = {}) => ({ TCP: { [port]: { HTTPS: true } }, Web: { [`${name}:${port}`]: { Handlers: handlers } } });
const served = web({ "/": { Proxy: TARGET } });
const answers = ({ machine = status(), serve = {}, operator = "me" }: { machine?: object; serve?: unknown; operator?: string } = {}): TailscaleAnswers => ({
  status: ok(machine), serve: ok(serve), prefs: ok({ OperatorUser: operator }), user: "me",
});
const setUp = (tailscale: TailscaleAnswers | null, remoteName: string | null = NAME) => setUpPlan({ remoteName, target: TARGET, tailscale });
const takeOff = (tailscale: TailscaleAnswers | null) => offPlan({ target: TARGET, tailscale });
const assertStops = (plan: ServePlan, ...words: RegExp[]) => {
  assert.equal(plan.kind, "stop", JSON.stringify(plan));
  for (const word of words) assert.match(plan.kind === "stop" ? plan.why : "", word);
};

test("RMT-R3: a machine that is ready gets one action, and a second run none", () => {
  for (const serve of [{}, null]) assert.deepEqual(setUp(answers({ serve })), { kind: "run", commands: [ON], operatorKnown: true });
  assert.equal(setUp(answers({ serve: served })).kind, "nothing");
  // Nothing to change: being Tailscale's operator isn't needed.
  assert.equal(setUp(answers({ serve: served, operator: "" })).kind, "nothing");
});

test("RMT-R3: without ui.remote, or with Tailscale missing, unreachable or logged out, it stops", () => {
  assertStops(setUp(answers(), null), /ui\.remote/);
  assertStops(setUp(null), /Tailscale is not installed/);
  const unreachable = { ...answers(), status: failed("failed to connect to local tailscaled") };
  assertStops(setUp(unreachable), /failed to connect to local tailscaled/);
  for (const BackendState of ["NeedsLogin", "NoState", "Stopped"]) assertStops(setUp(answers({ machine: status({ BackendState }) })), /sudo tailscale up/, new RegExp(BackendState));
  for (const BackendState of ["NeedsMachineAuth", "Starting"]) assertStops(setUp(answers({ machine: status({ BackendState }) })), new RegExp(BackendState));
});

test("RMT-R3: a machine whose tailnet name isn't ui.remote.name stops, both names said", () => {
  assertStops(setUp(answers(), "other.tail1234.ts.net"), /box\.tail1234\.ts\.net/, /other\.tail1234\.ts\.net/, /ui\.remote\.name/);
  assertStops(setUp(answers({ machine: status({ Self: { DNSName: "" } }) })), /no name on the tailnet/);
});

test("RMT-R3: Funnel on for the name stops it, with the line that turns it off", () => {
  const funnel = (serve: object, port: number) => ({ ...serve, AllowFunnel: { [`${NAME}:${port}`]: true } });
  assertStops(setUp(answers({ serve: funnel(served, 443) })), /Funnel/, /removes/, /sudo tailscale funnel --https=443 off$/);
  // On another port of the same name too.
  assertStops(setUp(answers({ serve: funnel(web({ "/": { Proxy: "http://127.0.0.1:3000" } }, { port: 8443 }), 8443) })), /sudo tailscale funnel --https=8443 off$/);
  assertStops(setUp(answers({ serve: funnel({ TCP: { 10000: { TCPForward: "127.0.0.1:22" } } }, 10000) })), /removes/, /sudo tailscale funnel --tcp=10000 off$/);
  assertStops(setUp(answers({ serve: funnel({ TCP: { 443: { TCPForward: "127.0.0.1:22", TerminateTLS: NAME } } }, 443) })), /sudo tailscale funnel --tls-terminated-tcp=443 off$/);
  // Left on with nothing behind it: "funnel … off" fails there; the line printed is a reset, which says what it removes.
  assertStops(setUp(answers({ serve: funnel({}, 443) })), /sudo tailscale funnel reset$/, /every/);
  assertStops(setUp(answers({ serve: { Foreground: { session: funnel(served, 443) } } })), /Funnel/, /terminal/);
  // Off, or another name's.
  assert.equal(setUp(answers({ serve: { ...served, AllowFunnel: { [`${NAME}:443`]: false, "old.tail1234.ts.net:443": true } } })).kind, "nothing");
});

test("RMT-Q13: something else on port 443 of the name stops it, named", () => {
  const other = { Proxy: "http://127.0.0.1:3000" };
  assertStops(setUp(answers({ serve: web({ "/": other }) })), /http:\/\/127\.0\.0\.1:3000/);
  // Beside the interface, its pages would share the interface's origin.
  assertStops(setUp(answers({ serve: web({ "/": { Proxy: TARGET }, "/app": other }) })), /\/app/, /http:\/\/127\.0\.0\.1:3000/);
  assertStops(setUp(answers({ serve: web({ "/": { Path: "/srv/files" } }) })), /\/srv\/files/);
  assertStops(setUp(answers({ serve: web({ "/ui": { Proxy: TARGET } }) })), /\/ui/);
  assertStops(setUp(answers({ serve: { TCP: { 443: { TCPForward: "127.0.0.1:22" } } } })), /127\.0\.0\.1:22/);
  assertStops(setUp(answers({ serve: { ...served, TCP: { 443: { HTTP: true } } } })), /plain HTTP/);
  assertStops(setUp(answers({ serve: { Foreground: { session: web({ "/": other }) } } })), /http:\/\/127\.0\.0\.1:3000/, /terminal/);
  // The interface itself, until that terminal is closed.
  assertStops(setUp(answers({ serve: { Foreground: { session: served } } })), /terminal/);
  assertStops(setUp(answers({ serve: web({ "/": { Text: "hello" } }) })), /a text/);
  assertStops(setUp(answers({ serve: web({ "/": { Redirect: "https://example.com" } }) })), /https:\/\/example\.com/);
  // Another port, or another name of the machine, is none of its business.
  for (const serve of [web({ "/": other }, { port: 8443 }), web({ "/": other }, { name: "old.tail1234.ts.net" })]) assert.deepEqual(setUp(answers({ serve })), { kind: "run", commands: [ON], operatorKnown: true });
});

test("RMT-R3: a user who isn't Tailscale's operator gets the one line to run", () => {
  for (const operator of ["", "someone"]) {
    assertStops(setUp(answers({ operator })), /sudo tailscale set --operator=\$USER/);
    assertStops(takeOff(answers({ operator, serve: served })), /sudo tailscale set --operator=\$USER/);
  }
  // The line would take the right from another account: it is named.
  assertStops(setUp(answers({ operator: "someone" })), /someone/);
  // No operator was ever set: the key itself is absent.
  const unset = { ...answers({ serve: served }), prefs: ok({}) };
  assertStops(setUp({ ...unset, serve: ok({}) }), /sudo tailscale set --operator=\$USER/);
  assertStops(takeOff(unset), /sudo tailscale set --operator=\$USER/);
  // The preferences can't be read: tailscale itself will say.
  for (const prefs of [failed("unknown subcommand"), { ok: true as const, text: "not JSON" }]) assert.deepEqual(setUp({ ...answers(), prefs }), { kind: "run", commands: [ON], operatorKnown: false });
});

test("RMT-R3: an answer of Tailscale that can't be read stops it: Funnel could be on", () => {
  for (const text of ["", "No serve config", "[]", '{"TCP":{"443":3}}', '{"TCP":{"443":{"TCPForward":3}}}', '{"Web":{"a:443":{"Handlers":{"/":{"Proxy":3}}}}}', '{"AllowFunnel":["x"]}', '{"Web":{"a:443":3}}', '{"Foreground":{"session":{"AllowFunnel":1}}}']) {
    assertStops(setUp({ ...answers(), serve: { ok: true, text } }), /tailscale serve status --json/);
  }
  assertStops(setUp({ ...answers(), serve: failed("access denied") }), /access denied/);
  for (const text of ["", "{}", "null"]) assertStops(setUp({ ...answers(), status: { ok: true, text } }), /tailscale status --json/);
});

test("RMT-R3: --off removes only what points to the interface on port 443, Funnel on or not", () => {
  assert.deepEqual(takeOff(answers({ serve: served })), { kind: "run", commands: [OFF], operatorKnown: true });
  const both = { ...web({ "/": { Proxy: TARGET }, "/app": { Proxy: "http://127.0.0.1:3000" } }), AllowFunnel: { [`${NAME}:443`]: true } };
  assert.deepEqual(takeOff(answers({ serve: both })), { kind: "run", commands: [OFF], operatorKnown: true });
  assert.deepEqual(takeOff(answers({ serve: web({ "/ui": { Proxy: `${TARGET}/` } }) })), { kind: "run", commands: [["serve", "--https=443", "--set-path=/ui", "off"]], operatorKnown: true });
  for (const serve of [{}, web({ "/": { Proxy: "http://127.0.0.1:3000" } }), { TCP: { 443: { TCPForward: "127.0.0.1:22" } } }]) assert.equal(takeOff(answers({ serve })).kind, "nothing");
  assertStops(takeOff(answers({ serve: { Foreground: { session: served } } })), /terminal/);
  assertStops(takeOff(null), /Tailscale is not installed/);
  assertStops(takeOff(answers({ machine: status({ BackendState: "Stopped" }) })), /sudo tailscale up/);
});

test("RMT-R3: the command lines of nbs ui serve", () => {
  const parse = (args: string[]): Record<string, unknown> => parseCommandLine(args);
  const fields = ({ ok: parsed, command, action, off, dryRun }: Record<string, unknown>) => [parsed, command, action, off, dryRun];
  assert.deepEqual(fields(parse(["ui", "serve"])), [true, "ui", "serve", false, false]);
  assert.deepEqual(fields(parse(["ui", "serve", "--off", "--dry-run"])), [true, "ui", "serve", true, true]);
  const refused: [string[], RegExp][] = [
    [["ui", "--off"], /^--off is only for nbs ui serve$/],
    [["ui", "pair", "--off"], /^--off is only for nbs ui serve$/],
    [["ui", "serve", "phone"], /^unexpected argument: phone$/],
    [["ui", "serve", "--port", "9000"], /^nbs ui serve has no --port$/],
    [["ui", "serve", "--foreground"], /^nbs ui serve has no --foreground$/],
    [["ui", "devices", "--dry-run"], /^nbs ui devices has no --dry-run$/],
  ];
  for (const [args, error] of refused) {
    const parsed = parse(args);
    assert.equal(parsed.ok, false, args.join(" "));
    assert.match(String(parsed.error), error);
  }
});
