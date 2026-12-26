# ADR-0024: The review interface may use npm packages; the scripts that change the system stay on built-in modules

- **Status:** accepted (by the user's merge of the spec [BRD](../specs/BRD-board.md), BRD-D9)
- **Date:** 2026-12-11
- **Related:** amends [ADR-0002](0002-node-built-in-modules-only.md); spec decisions PRV-D7, BRD-D9; [ADR-0018](0018-typescript-dev-only-typecheck.md)

## Context
ADR-0002 keeps every script of this repo on Node's built-in modules: each npm package adds an install step on the host, a lockfile, updates to follow and supply-chain exposure, and the host must be rebuildable from a clone and `node`. Its context also says the scripts run as `factory`; today `nbs` and its interface run as the user's normal account, the one that holds the GitHub credentials and personal keys the VMs are kept away from.

The review interface (`nbs ui`, spec UI) serves the review reports, which are Markdown. Shown as plain text (PRV-D7) they are hard to read, and the interface is expected to grow into a page the user reviews from every day. Rendering Markdown safely, and later a richer page, means either code written by hand for each piece or packages. The decision of 2026-12-11: the interface has to be nice to read, and avoiding every package there is not worth its cost.

## Decision
- The review interface (`nbs ui` and what it serves) may use npm packages. Each is pinned in `package.json` and the lockfile, installed with `npm ci --ignore-scripts` (no package runs code at install), and named with its reason in the PR that adds it. Packages stay few.
- `nbs factory init|update` runs that `npm ci --ignore-scripts` in the engine checkout; the host install docs say so.
- The scripts that change the system (VMs, hooks, the gate, the firewall, the log copy, the migration, prune) stay on built-in modules only, as ADR-0002 says: they keep running from a clone and `node`.
- The first package: `markdown-it`, with `html: false` (raw HTML in a report is shown as text, never run), to render the review reports (PRV-D7).

### What the board needs of it
The board (spec BRD, BRD-R9) is where the reports are read, so it is what first uses a package:
- `markdown-it` at one exact version, `html: false`, no linkify. It brings six packages with it (argparse, entities, linkify-it, mdurl, punycode.js, uc.micro): the lockfile pins all seven, and the pull request that adds them names them.
- The interface sets its own link rule (http, https; anything else is text), shows an image as a link, and writes no inline style: the package accepts `mailto:` and puts a `style` attribute on the cells of an aligned table.
- One module imports it, when a report is first rendered. `nbs board`, `nbs merge`, the state pass and everything else of the interface stay on built-in modules; without the package a report is plain text, with one line saying why.
- It is installed in the checkout the interface's service runs, by `npm ci --ignore-scripts --omit=dev`, a step of `nbs factory init|update`. `--omit=dev` keeps the typecheck's packages off the host; the installed engine gets no package.

## Alternatives considered
- **Built-in modules everywhere (ADR-0002 as is):** reports shown as plain text, or a Markdown renderer written by hand and maintained here; every later interface feature the same. Rejected: the cost grows with the interface, for little gain over a pinned, reviewed package.
- **Vendor the package** (its file copied into the repo, no `npm ci`): no install step on the host, but updates by hand and a copy that drifts from upstream. Kept in mind if `npm ci` on the host becomes a problem.
- **Packages anywhere in `ops/`:** rejected: the scripts that change the system are where ADR-0002's reasons (the host rebuilt from a clone, the most privileged steps) still hold.

## Consequences
- The engine checkout needs `npm ci --ignore-scripts` before `nbs ui` renders reports; `nbs factory init|update` does it, and the interface says what to run when the packages are missing.
- A supply-chain risk enters the user's account through the interface: packages pinned, installed without scripts, few, and each one reviewed when added or updated.
- CI already runs `npm ci --ignore-scripts` for the typecheck (ADR-0018): the same lockfile serves both.
- PRV-D7's plain-text display is replaced by the rendering; `html: false` keeps UI-R12's rule that nothing in a report runs in the page.
