# Coding Conventions

Rules for code that stays readable and consistent, whether written by people or by coding agents. Each rule comes with the reason behind it, so you can judge the edge cases.

Where a rule can be checked by a tool (linter, type checker, architecture test), the tool enforces it; this document explains why.

**In this repo:** scripts use Node's built-in modules only at run time (ADR-0002), so there is no linter or schema library. The one tool is TypeScript's type checker, dev-only (ADR-0018): `npm run typecheck` checks the converted modules (`ops/**/*.ts`). Other rules a tool would enforce elsewhere are checked in review, and parsers (rule 1) are small hand-written functions with unit tests.

**TypeScript here (ADR-0018):** Node runs the `.ts` files itself by stripping their types, so only erasable syntax is allowed (`erasableSyntaxOnly`): no `enum`, no `namespace`, no parameter properties; use a union of strings or an object `as const`. Types are imported with `import type` (`verbatimModuleSyntax`), and imports name the file with its extension (`./config.ts`). A converted module states its types in TypeScript, not in JSDoc `@param`/`@returns` tags; the doc comment keeps the prose (rule 12). A module still `.mjs` keeps its JSDoc types until its conversion.

---

## 1. Parse, don't validate — at the boundaries

**Rule:** Untrusted data (API requests, database reads, environment/config, files, third-party responses) is parsed **once, at the edge**, into typed domain objects. Code inside the boundary trusts those types and does not re-check them.

**Vocabulary:**
- **Typed domain object:** a type that represents a business concept and can only hold valid values, e.g. `EmailAddress` rather than `string`, `PositiveAmountInCents` rather than `number`, `Order` rather than a loose JSON object. It can only be created through its parser, so holding one proves the value was checked.
- **Parse vs validate:** validating checks raw data and returns yes/no, leaving you with the same untyped data. Parsing checks it *and* returns a typed value, so the result of the check is carried forward by the type.
- **Schema library (e.g. zod):** describes the expected shape of data once, and gives both the runtime check and the static type from that single description.

**Why:** Validation scattered through the code is always incomplete: someone forgets a check somewhere. Parsing once at the edge means invalid data never enters the core, and the type system proves it everywhere, including in files a reader (or agent) never opened. It also answers "where is this input tested?": at the boundary, and only there.

## 2. The core only receives valid data

**Rule:** Domain functions take already-parsed types (e.g. `EmailAddress`, `PositiveAmount`), not raw strings or numbers. If a value can be invalid, its type should say so.

**Why:** A function that accepts `string` for an email has to either re-validate or trust blindly. A dedicated type makes invalid states unrepresentable and removes defensive checks from business logic.

## 3. One function, one purpose — measured by its name

**Rule:** A function's name should describe everything it does. If the name needs "and", split it. Don't split further than that.

**Why:** Short, focused functions are easy to test and reuse. But over-splitting into many tiny functions forces the reader to jump around to follow one idea. The name test finds the right size better than a line count.

## 4. Pure core, imperative shell

**Rule:** Business logic lives in pure functions: same input, same output, no side effects. I/O (database, network, clock, randomness, logging) happens at the edges, which call into the core.

**Why:** Pure functions are trivial to test (no mocks), safe to reuse, and easy to reason about. Keeping effects at the edges also lines up with the architecture rules: the domain layer never depends on infrastructure.

## 5. Immutability by default — not functional purism

**Rule:** Don't mutate inputs or shared state; return new values. Use plain, readable code rather than point-free chains or heavy functional libraries.

**Why:** Immutability removes a whole class of bugs (unexpected changes from elsewhere). Dogmatic functional style, on the other hand, often costs readability for little gain. The goal is predictable code, not a paradigm.

## 6. Clear names, even if long

**Rule:** Prefer `pendingRefundTotalInCents` over `amt`. Include units and meaning when they matter.

**Why:** Code is read far more often than written. A long, boring, exact name saves the reader from looking up what something is. Autocomplete makes the typing cost negligible.

## 7. One concept, one name — everywhere

**Rule:** Each domain concept has exactly one name across the codebase, recorded in the project glossary. No synonyms (`user` / `customer` / `account` / `client` for the same thing).

**Why:** Synonyms make readers wonder whether two names mean two things. Agents in particular drift into synonyms because each session only sees part of the code. A glossary is the cheapest fix for codebase-wide consistency.

## 8. No single-letter names, except in tiny scopes

**Rule:** Single-letter variables are allowed only for short loop indices (`i`, `j`) and `_` for unused values. A linter enforces it where there is one; in this repo, review does.

**Why:** A one-letter name carries no meaning outside a two-line scope. Leaving it to the linter ends the debate and keeps reviews about substance.

## 9. One error policy

**Rule:** The project defines one policy for errors, and everyone follows it. A common, sound policy:
- **Expected failures** (business outcomes: validation failed, not found, insufficient funds) are **returned** as typed results the caller must handle.
- **Unexpected failures** (bugs, database down, broken invariants) are **thrown**, and handled once, at the boundary (request handler, job runner), which logs and responds.

Errors are typed: a class or a code the caller can branch on, never a bare string or a generic `Error("failed")`.

Catch an error only if you can handle it: recover, translate it into a domain error, or add context and rethrow. Never swallow it (`catch {}`, or catch-log-and-continue with a default value).

**Why:** When each function fails its own way, every caller has to guess. Typed errors let callers react precisely instead of parsing messages. A swallowed error turns a loud, fixable failure into silent wrong data, discovered weeks later.

## 10. One way to do common things

**Rule:** HTTP calls, dates, logging, configuration and ID generation each go through one agreed library or wrapper. Alternatives are banned in lint config (in this repo, in review: `node:fs`, `node:child_process`, and `console` for output).

**Why:** Several ways to do the same thing multiply bugs and review effort. Developers usually reuse what they see already in the code, but nobody sees all of it: a newcomer, someone in a hurry, or a coding agent that only opened a few files will reach for the library they know best. A lint ban catches that at the moment it happens.

## 11. No premature abstraction

**Rule:** Don't add an abstraction until there are at least three real uses (the rule of three). Typical premature abstractions:
- an interface with a single implementation,
- a factory that only ever creates one thing,
- a generic `Repository<T>` or `BaseService` used by one entity,
- options and parameters nobody passes,
- a strategy pattern with one strategy.

**Exceptions:** abstractions required by the architecture (an interface in the domain implemented by infrastructure) and seams genuinely needed for testing.

**Why:** Each abstraction is a layer the reader must go through to see what actually happens. Built for an imagined future, it usually guesses that future wrong, and a wrong abstraction is harder to remove than duplication: other code grows around its shape. By the third real use, the actual pattern is visible. "Duplication is far cheaper than the wrong abstraction" (Sandi Metz).

## 12. Comments carry what the code can't

**Rule:** Comments hold information the code itself can't express. Four kinds are welcome:

| Kind | Where | Contents |
|---|---|---|
| **Contract** (doc comment) | Every exported / public function | What it does; input constraints types don't capture (units, ranges, formats); return value; errors it can raise; side effects |
| **Decision** | Wherever there was a real choice | Why this approach, what was rejected, link to the decision (e.g. `RFD-D1`) |
| **Warning** | Non-obvious constraints | "Order matters: X must run before Y", workarounds with a link to the bug |
| **Overview** | Top of a complex algorithm | The approach in a few lines, before the details |

Not welcome: comments that restate the line below (`// increment counter`). If code needs one, rename or restructure it. TODOs must reference a ticket.

Prefer encoding constraints in types (`PositiveAmountInCents`) over describing them in comments: types are checked, comments aren't.

**Why:** A good name says *what*; it can't say *under which conditions* or *why this way*. Contracts let callers use a function without reading its body. Decision comments stop the next developer from "fixing" a deliberate choice. Restating comments, though, go stale as soon as the code changes, and a wrong comment is worse than none. This is a judgment rule, applied in review: private trivial helpers don't need a contract.

## 13. Each kind of code has its test level

**Vocabulary:**
- **Domain:** business logic: rules, calculations, decisions. Ideally pure (rule 4).
- **Adapter:** code that connects the domain to the outside world: repositories (database), API clients, controllers, message handlers. Includes the boundary parsers of rule 1.
- **Unit test:** tests a function or module alone, with no I/O. Runs in milliseconds.
- **Integration test:** tests code against a real dependency: a real database in a container, an HTTP stub server.
- **End-to-end (E2E) test:** tests the whole running system through its external interface (browser, public API), as a user would.

**Rule:**
- Domain logic and parsers → unit tests, many of them, including edge cases.
- Adapters → integration tests against real dependencies, not mocks of them.
- Main user flows → a few E2E tests.

Tests check behavior, not implementation details.

**Why:** Each kind of code is tested where it's cheapest and most meaningful. Domain logic is pure, so unit tests are fast and exhaustive. Adapters exist to talk to the outside world, so mocking that world tests nothing. E2E tests prove the pieces fit, but are slow and brittle, so keep them few. Tests tied to internals break on every refactor without catching real bugs.

The exact balance between unit and integration tests is debated (the "test pyramid" favors unit tests, the "testing trophy" favors integration tests); the principle of matching test level to kind of code holds either way.

## 14. Feature flags are temporary, and marked for removal

**Rule:** Unfinished features merge behind a flag. Every piece of code that exists only for the flag (the check itself, the old path kept alongside the new one, the flag definition) carries a cleanup comment:

```ts
// FLAG-CLEANUP(refund-limits): remove this branch once refund limits are validated in production (RFD, #12)
```

The flag is listed in the feature's spec. Removing it is its own task, done after validation in production, using `git grep "FLAG-CLEANUP(<flag>)"` to find every place.

**Why:** Flags let every PR merge without exposing unfinished work, which keeps main always releasable. But flags left behind become dead branches nobody dares to delete. A searchable, uniform comment turns the cleanup into a mechanical task instead of an archaeology exercise.

---

## Enforced by tools

**In this repo:** the types, by `npm run typecheck` (`tsc`) on `ops/**/*.ts` (CI's `typecheck`); everything below is checked in review (see the note at the top).

These rules are checked automatically rather than in review:

- Single-letter names (`id-length` with exceptions)
- Nesting depth, function complexity, parameter count
- Magic numbers
- Unhandled promises (`no-floating-promises`)
- Banned libraries (rule 10)
- Layer and dependency rules (architecture tests)
- Formatting
