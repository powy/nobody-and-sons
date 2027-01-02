// RMT-R3: what nbs ui serve and nbs ui serve --off do to Tailscale Serve, decided from the texts of `tailscale status
// --json`, `tailscale serve status --json` and `tailscale debug prefs`. Pure: ops/lib/ui-serve-io.ts asks Tailscale and
// runs the commands.
import { isObject } from "./review-plan.ts";
import { parseJson } from "./ui-pairing.ts";

/** What a tailscale command printed, or why it couldn't be asked. */
export type Told = { ok: true; text: string } | { ok: false; why: string };

/** What Tailscale says of this machine. `prefs` is where its operator is named; `user` is who runs nbs. */
export type TailscaleAnswers = { status: Told; serve: Told; prefs: Told; user: string };

/**
 * stop: nothing may change, and why; nothing: it is already as asked; run: the arguments of each tailscale command.
 * Not the host scripts' {stops, actions, notes}: one reason or the commands, never both, and no note.
 * operatorKnown is false when Tailscale didn't say who its operator is: a refusal may then come from that.
 */
export type ServePlan = { kind: "stop"; why: string } | { kind: "nothing" } | { kind: "run"; commands: string[][]; operatorKnown: boolean };

type Handler = { Proxy?: string; Path?: string; Redirect?: string };
/** ipn.ServeConfig, the part read here. Foreground: the entries of `tailscale serve` commands running in a terminal. */
type ServeConfig = {
  TCP?: Record<string, { HTTP?: boolean; HTTPS?: boolean; TCPForward?: string; TerminateTLS?: string }> | null;
  Web?: Record<string, { Handlers?: Record<string, Handler> | null }> | null;
  AllowFunnel?: Record<string, boolean> | null;
  Foreground?: Record<string, ServeConfig> | null;
};
/** This host as Tailscale knows it. operator: who may change its settings, "" when nobody was named, null when that can't be read. */
type TailnetHost = { name: string; config: ServeConfig; operator: string | null; user: string };
type Stop = { kind: "stop"; why: string };

const HTTPS_PORT = "443";
export const OPERATOR_LINE = "sudo tailscale set --operator=$USER";

const stop = (why: string): Stop => ({ kind: "stop", why });

/** Absent, null, or an object whose every value passes. */
const isMapOf = (value: unknown, passes: (entry: unknown) => boolean): boolean => value === undefined || value === null || (isObject(value) && Object.values(value).every(passes));
const hasTexts = (value: unknown, ...keys: string[]): boolean => isObject(value) && keys.every((key) => value[key] === undefined || typeof value[key] === "string");
const isServeConfig = (value: unknown): value is ServeConfig =>
  isObject(value) &&
  isMapOf(value.TCP, (entry) => hasTexts(entry, "TCPForward")) &&
  isMapOf(value.Web, (entry) => isObject(entry) && isMapOf(entry.Handlers, (handler) => hasTexts(handler, "Proxy", "Path", "Redirect"))) &&
  isMapOf(value.AllowFunnel, (on) => typeof on === "boolean") &&
  isMapOf(value.Foreground, isServeConfig);

/** The name of the operator: the key is absent when none was ever set. */
const operatorIn = (prefs: Told): string | null => {
  const said = prefs.ok ? parseJson(prefs.text) : undefined;
  return isObject(said) ? String(said.OperatorUser ?? "") : null;
};

/** This host's name on the tailnet, what Serve holds and its operator, or why nothing can be decided. */
const readTailnetHost = (tailscale: TailscaleAnswers | null): Stop | ({ kind: "host" } & TailnetHost) => {
  if (!tailscale) return stop("Tailscale is not installed on this host (no tailscale command): https://tailscale.com/download");
  const { status, serve } = tailscale;
  if (!status.ok) return stop(`tailscale status --json failed: ${status.why}`);
  const said = parseJson(status.text);
  if (!isObject(said) || typeof said.BackendState !== "string") return stop("the answer of tailscale status --json can't be read");
  const state = said.BackendState;
  if (["NeedsLogin", "NoState", "Stopped"].includes(state)) return stop(`Tailscale is not connected (${state}): run sudo tailscale up, then this again`);
  if (state !== "Running") return stop(`Tailscale is not ready (${state}): see tailscale status, then run this again`);
  const name = isObject(said.Self) && typeof said.Self.DNSName === "string" ? said.Self.DNSName.replace(/\.$/, "").toLowerCase() : "";
  if (!name) return stop("this machine has no name on the tailnet: turn MagicDNS on in Tailscale's admin page");
  if (!serve.ok) return stop(`tailscale serve status --json failed: ${serve.why}`);
  // `null` when nothing was ever served. Anything else unexpected stops: Funnel could be on in what isn't understood.
  const config = parseJson(serve.text) ?? (serve.text.trim() === "null" ? {} : undefined);
  return isServeConfig(config) ? { kind: "host", name, config, operator: operatorIn(tailscale.prefs), user: tailscale.user } : stop("the answer of tailscale serve status --json can't be read");
};

const foregrounds = ({ Foreground }: ServeConfig): ServeConfig[] => Object.values(Foreground ?? {});
const handlersOn443 = (config: ServeConfig, name: string): [string, Handler][] => Object.entries(config.Web?.[`${name}:${HTTPS_PORT}`]?.Handlers ?? {});
const pointsTo = ({ Proxy }: Handler, target: string): boolean => Proxy?.replace(/\/$/, "") === target;

/** The ports of this name that Funnel opens to the Internet. */
const funnelPorts = ({ AllowFunnel }: ServeConfig, name: string): string[] =>
  Object.entries(AllowFunnel ?? {}).filter(([address, on]) => on && address.startsWith(`${name}:`)).map(([address]) => address.slice(name.length + 1));

/** How to turn Funnel off on a port, the line to run last: `funnel … off` takes the kind of entry it is, and fails when there is none. */
const howToTurnFunnelOff = ({ TCP, Web }: ServeConfig, name: string, port: string): string => {
  const entry = TCP?.[port];
  const kind = entry?.TCPForward ? (entry.TerminateTLS ? "tls-terminated-tcp" : "tcp") : "https";
  return entry?.TCPForward || Web?.[`${name}:${port}`]
    ? `this line also removes what is served there: sudo tailscale funnel --${kind}=${port} off`
    : `nothing is served there any more, and this line removes every entry of Serve and Funnel: sudo tailscale funnel reset`;
};

const funnelStop = ({ name, config }: TailnetHost): Stop | null => {
  const [port] = funnelPorts(config, name);
  if (port) return stop(`Funnel opens ${name}:${port} to the Internet. Turn it off, then run this again: ${howToTurnFunnelOff(config, name, port)}`);
  return foregrounds(config).some((session) => funnelPorts(session, name).length > 0)
    ? stop(`Funnel opens ${name} to the Internet, from a tailscale funnel command running in a terminal: end it there, then run this again`)
    : null;
};

/** What port 443 of this name serves beside the interface at `/`, in words. */
const othersOn443 = (config: ServeConfig, name: string, target: string): string[] => {
  const entry = config.TCP?.[HTTPS_PORT];
  return [
    ...(entry?.TCPForward ? [`TCP → ${entry.TCPForward}`] : []),
    ...(entry?.HTTP ? ["plain HTTP"] : []),
    ...handlersOn443(config, name)
      .filter(([path, handler]) => path !== "/" || !pointsTo(handler, target))
      .map(([path, { Proxy, Path, Redirect }]) => `${path} → ${Proxy ?? Path ?? Redirect ?? "a text"}`),
  ];
};

/** RMT-Q13. Another path would share the interface's origin, which its checks of a form trust (RMT-R7). */
const takenStop = ({ name, config }: TailnetHost, target: string): Stop | null => {
  const others = othersOn443(config, name, target);
  if (others.length > 0) return stop(`port 443 of ${name} already serves something else (${others.join(", ")}): take it off that port (tailscale serve status shows it), then run this again`);
  // A terminal's entry on the port, the interface's included, keeps Tailscale from adding a lasting one.
  const session = foregrounds(config).find((candidate) => candidate.TCP?.[HTTPS_PORT]);
  if (!session) return null;
  const what = othersOn443(session, name, target).join(", ") || "the interface";
  return stop(`port 443 of ${name} is served from a terminal (${what}), by a tailscale serve command: end it there, then run this again`);
};

/** The commands to run, or a stop when the user isn't the one Tailscale lets change Serve. */
const changePlan = ({ operator, user }: TailnetHost, commands: string[][]): ServePlan => {
  if (operator === null || operator === user) return { kind: "run", commands, operatorKnown: operator !== null };
  const now = operator ? ` It is ${operator} now, and the line replaces them.` : "";
  return stop(`only Tailscale's operator may change Serve.${now} Run this once, then this command again: ${OPERATOR_LINE}`);
};

/** RMT-R3: brings HTTPS from the tailnet to the interface at `target`. `tailscale` is null when it isn't installed. */
export const setUpPlan = ({ remoteName, target, tailscale }: { remoteName: string | null; target: string; tailscale: TailscaleAnswers | null }): ServePlan => {
  if (remoteName === null) return stop("remote access is off: this host's file has no ui.remote (config/README.md)");
  const host = readTailnetHost(tailscale);
  if (host.kind === "stop") return host;
  if (host.name !== remoteName) return stop(`this machine is ${host.name} on the tailnet, but ui.remote.name says ${remoteName}: correct it in this host's file, or rename the machine`);
  const refusal = funnelStop(host) ?? takenStop(host, target);
  if (refusal) return refusal;
  // Past takenStop, all that port 443 of the name can still serve is the interface, at `/`.
  const served = handlersOn443(host.config, host.name).length > 0 && host.config.TCP?.[HTTPS_PORT]?.HTTPS === true;
  return served ? { kind: "nothing" } : changePlan(host, [["serve", "--bg", `--https=${HTTPS_PORT}`, target]]);
};

/** RMT-R3: removes what points to the interface on port 443, and nothing else. Needs no ui.remote, and no Funnel off: it only closes. */
export const offPlan = ({ target, tailscale }: { target: string; tailscale: TailscaleAnswers | null }): ServePlan => {
  const host = readTailnetHost(tailscale);
  if (host.kind === "stop") return host;
  const pathsIn = (config: ServeConfig) => handlersOn443(config, host.name).filter(([, handler]) => pointsTo(handler, target)).map(([path]) => path);
  if (foregrounds(host.config).some((session) => pathsIn(session).length > 0)) return stop("the interface is served from a terminal, by a tailscale serve command: end it there, then run this again");
  const paths = pathsIn(host.config);
  // Without --set-path, every path of the port would go.
  return paths.length === 0 ? { kind: "nothing" } : changePlan(host, paths.map((path) => ["serve", `--https=${HTTPS_PORT}`, `--set-path=${path}`, "off"]));
};
