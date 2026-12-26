// What the general review needs in the base image, when the host asks for it with `vm.generalReview` (CUT-R8): Codex's
// helper program, bubblewrap and its AppArmor profile, then the proof that Codex runs a command in its sandbox. Codex
// itself is in every image (CUT-Q15). Pure text for guestBuildScript (base-image-content.mjs).
import { AGENT, codexHelperAsset, codexHelperUrl } from "./layout.mjs";

/** The proof's script, read from the repo at the build's commit and piped to the image's Node. */
export const SANDBOX_PROOF_SOURCE = "ops/lib/codex-sandbox-proof.mjs";

// Ubuntu 24.04 refuses user namespaces to a program without an AppArmor profile that allows them, and bubblewrap
// makes its sandbox with one. The profile allows it through /usr/bin/bwrap, so to any program started with bwrap: fine
// here, the agent is already root in its VM (IMG-Q4). docs/runbooks/install-factory.md holds the same profile by hand.
export const BWRAP_PROFILE = `# Lets bubblewrap create the user namespace of Codex's sandbox (CUT-R8).
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,

  include if exists <local/bwrap>
}
`;

/** guestBuildScript's own ways to write a command: apt, a command as the agent, the failure of the build. */
type ScriptWriters = { apt: string; agentEnv: string; asAgent: (command: string) => string; fail: (what: string) => string };

/** The lines that install the sandbox, after Codex: its helper goes next to it, where Codex looks for it. */
export const sandboxInstallLines = (codex: { version: string; helperSha256: Record<string, string> }, platform: string, { apt, asAgent, fail }: ScriptWriters): string => {
  const asset = codexHelperAsset(platform);
  return `
# The general review's sandbox (CUT-R8, vm.generalReview): Codex's helper, from Codex's own release, and bubblewrap.
${asAgent(`{ curl -fsSL --retry 3 -o ~/.local/share/nbs/codex-helper.tar.gz ${codexHelperUrl(codex.version, platform)}; echo "${codex.helperSha256[platform]}  $HOME/.local/share/nbs/codex-helper.tar.gz" | sha256sum --check --strict; tar -xzf ~/.local/share/nbs/codex-helper.tar.gz -C ~/.local/share/nbs; install -m 755 ~/.local/share/nbs/${asset} ~/.local/bin/codex-code-mode-host; rm -f ~/.local/share/nbs/codex-helper.tar.gz ~/.local/share/nbs/${asset}; } >> ~/.local/share/nbs/tools.log 2>&1`)}
${apt} install -y bubblewrap
printf '%s' '${Buffer.from(BWRAP_PROFILE, "utf8").toString("base64")}' | base64 -d > /etc/apparmor.d/bwrap
chmod 644 /etc/apparmor.d/bwrap
apparmor_parser -r /etc/apparmor.d/bwrap || ${fail("AppArmor refuses /etc/apparmor.d/bwrap")}
`;
};

/** The line that proves it, as the agent: Codex, not signed in, runs one command in its sandbox. */
export const sandboxProofLines = (proofBase64: string, { agentEnv, fail }: ScriptWriters): string => `
# Codex runs a command in its sandbox, through its helper (CUT-R8): its version alone would not show it.
proof=$(printf '%s' '${proofBase64}' | base64 -d | ${agentEnv} node --input-type=module - /home/${AGENT}/.local/bin/codex 2>&1) || ${fail(`Codex can't run a command in its sandbox: $(tail -n 5 <<<"$proof" | tr '\\n' ' ')`)}
`;
