// RMT-R3: what nbs ui serve and nbs ui serve --off do to Tailscale Serve, decided from the texts of `tailscale status
// --json`, `tailscale serve status --json` and `tailscale debug prefs`. Pure: ops/lib/ui-serve-io.ts asks Tailscale and
// runs the commands.

/** What a tailscale command printed, or why it couldn't be asked. */
export type Told = { ok: true; text: string } | { ok: false; why: string };

/** What Tailscale says of this machine. `prefs` is where its operator is named; `user` is who runs nbs. */
export type TailscaleAnswers = { status: Told; serve: Told; prefs: Told; user: string };

/**
 * stop: nothing may change, and why; nothing: it is already as asked; run: the arguments of each tailscale command.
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
type Machine = { name: string; config: ServeConfig };
type Stop = { kind: "stop"; why: string };

const HTTPS_PORT = "443";
export const OPERATOR_LINE = "sudo tailscale set --operator=$USER";

const stop = (why: string): Stop => ({ kind: "stop", why });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Absent, null, or an object whose every value passes. */
const isMapOf = (value: unknown, passes: (entry: unknown) => boolean): boolean => value === undefined || value === null || (isRecord(value) && Object.values(value).every(passes));
const isServeConfig = (value: unknown): value is ServeConfig =>
  isRecord(value) &&
  isMapOf(value.TCP, isRecord) &&
  isMapOf(value.Web, (entry) => isRecord(entry) && isMapOf(entry.Handlers, isRecord)) &&
  isMapOf(value.AllowFunnel, (on) => typeof on === "boolean") &&
  isMapOf(value.Foreground, isServeConfig);

/** The value of a JSON text, undefined when it is none. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** This machine's name on the tailnet and what Serve holds, or why nothing can be decided. */
const readMachine = (tailscale: TailscaleAnswers | null): Stop | ({ kind: "machine" } & Machine) => {
  if (!tailscale) return stop("Tailscale is not installed on this host (no tailscale command): https://tailscale.com/download");
  const { status, serve } = tailscale;
  if (!status.ok) return stop(`tailscale status --json failed: ${status.why}`);
  const said = parseJson(status.text);
  if (!isRecord(said) || typeof said.BackendState !== "string") return stop("the answer of tailscale status --json can't be read");
  const state = said.BackendState;
  if (["NeedsLogin", "NoState", "Stopped"].includes(state)) return stop(`Tailscale is not connected (${state}): run sudo tailscale up, then this again`);
  if (state !== "Running") return stop(`Tailscale is not ready (${state}): see tailscale status, then run this again`);
  const name = isRecord(said.Self) && typeof said.Self.DNSName === "string" ? said.Self.DNSName.replace(/\.$/, "").toLowerCase() : "";
  if (!name) return stop("this machine has no name on the tailnet: turn MagicDNS on in Tailscale's admin page");
  if (!serve.ok) return stop(`tailscale serve status --json failed: ${serve.why}`);
  // `null` when nothing was ever served. Anything else unexpected stops: Funnel could be on in what isn't understood.
  const config = parseJson(serve.text) ?? (serve.text.trim() === "null" ? {} : undefined);
  return isServeConfig(config) ? { kind: "machine", name, config } : stop("the answer of tailscale serve status --json can't be read");
};

const foregrounds = ({ Foreground }: ServeConfig): ServeConfig[] => Object.values(Foreground ?? {});
const handlersOn443 = (config: ServeConfig, name: string): [string, Handler][] => Object.entries(config.Web?.[`${name}:${HTTPS_PORT}`]?.Handlers ?? {});
const pointsTo = ({ Proxy }: Handler, target: string): boolean => Proxy?.replace(/\/$/, "") === target;

/** The ports of this name that Funnel opens to the Internet. */
const funnelPorts = ({ AllowFunnel }: ServeConfig, name: string): string[] =>
  Object.entries(AllowFunnel ?? {}).filter(([address, on]) => on && address.startsWith(`${name}:`)).map(([address]) => address.slice(name.length + 1));

/** How to turn Funnel off on a port: `funnel … off` takes the kind of entry it is, and fails when there is none. */
const funnelOffLine = ({ TCP, Web }: ServeConfig, name: string, port: string): string => {
  const entry = TCP?.[port];
  if (entry?.TCPForward) return `sudo tailscale funnel --${entry.TerminateTLS ? "tls-terminated-tcp" : "tcp"}=${port} off`;
  if (Web?.[`${name}:${port}`]) return `sudo tailscale funnel --https=${port} off (it removes what was served there too)`;
  return "sudo tailscale funnel reset (nothing is served on that port; it removes every entry of Serve and Funnel)";
};

const funnelStop = ({ name, config }: Machine): Stop | null => {
  const [port] = funnelPorts(config, name);
  if (port) return stop(`Funnel opens ${name}:${port} to the Internet. Turn it off, then run this again: ${funnelOffLine(config, name, port)}`);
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
const takenStop = ({ name, config }: Machine, target: string): Stop | null => {
  const others = othersOn443(config, name, target);
  if (others.length > 0) return stop(`port 443 of ${name} already serves something else (${others.join(", ")}): take it off that port (tailscale serve status shows it), then run this again`);
  // A terminal's entry on the port, the interface's included, keeps Tailscale from adding a lasting one.
  const session = foregrounds(config).find((candidate) => candidate.TCP?.[HTTPS_PORT]);
  if (!session) return null;
  const what = othersOn443(session, name, target).join(", ") || "the interface";
  return stop(`port 443 of ${name} is served from a terminal (${what}), by a tailscale serve command: end it there, then run this again`);
};

/** Whether the user may change Tailscale's settings; null when its preferences can't be read. */
const isOperator = ({ prefs, user }: TailscaleAnswers): boolean | null => {
  const said = prefs.ok ? parseJson(prefs.text) : undefined;
  // The key is absent when no operator was ever set.
  return isRecord(said) ? said.OperatorUser === user : null;
};

const runAsOperator = (tailscale: TailscaleAnswers | null, commands: string[][]): ServePlan => {
  const operator = tailscale ? isOperator(tailscale) : null;
  if (operator === false) return stop(`only Tailscale's operator may change Serve. Run this once, then this command again: ${OPERATOR_LINE}`);
  return { kind: "run", commands, operatorKnown: operator !== null };
};

/** RMT-R3: brings HTTPS from the tailnet to the interface at `target`. `tailscale` is null when it isn't installed. */
export const setUpPlan = ({ remoteName, target, tailscale }: { remoteName: string | null; target: string; tailscale: TailscaleAnswers | null }): ServePlan => {
  if (remoteName === null) return stop("remote access is off: this host's file has no ui.remote (config/README.md)");
  const machine = readMachine(tailscale);
  if (machine.kind === "stop") return machine;
  if (machine.name !== remoteName) return stop(`this machine is ${machine.name} on the tailnet, but ui.remote.name says ${remoteName}: correct it in this host's file, or rename the machine`);
  const refusal = funnelStop(machine) ?? takenStop(machine, target);
  if (refusal) return refusal;
  const served = handlersOn443(machine.config, machine.name).length > 0 && machine.config.TCP?.[HTTPS_PORT]?.HTTPS === true;
  return served ? { kind: "nothing" } : runAsOperator(tailscale, [["serve", "--bg", `--https=${HTTPS_PORT}`, target]]);
};

/** RMT-R3: removes what points to the interface on port 443, and nothing else. Needs no ui.remote, and no Funnel off: it only closes. */
export const offPlan = ({ target, tailscale }: { target: string; tailscale: TailscaleAnswers | null }): ServePlan => {
  const machine = readMachine(tailscale);
  if (machine.kind === "stop") return machine;
  const pathsIn = (config: ServeConfig) => handlersOn443(config, machine.name).filter(([, handler]) => pointsTo(handler, target)).map(([path]) => path);
  if (foregrounds(machine.config).some((session) => pathsIn(session).length > 0)) return stop("the interface is served from a terminal, by a tailscale serve command: end it there, then run this again");
  const paths = pathsIn(machine.config);
  // Without --set-path, every path of the port would go.
  return paths.length === 0 ? { kind: "nothing" } : runAsOperator(tailscale, paths.map((path) => ["serve", `--https=${HTTPS_PORT}`, `--set-path=${path}`, "off"]));
};
