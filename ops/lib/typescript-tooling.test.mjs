// The TypeScript tooling's files, read as text (spec docs/specs/TS-typescript.md, TS-R1–R3): no YAML parser (ADR-0002),
// so the CI and Mergify files are read line by line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${REPO}${path}`, "utf8");
const EXACT = /^\d+\.\d+\.\d+$/;

test("TS-R1: package.json is private, an ES module package, with typescript and @types/node only, pinned exactly", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, "module");
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ["@types/node", "typescript"]);
  assert.equal(pkg.dependencies, undefined, "nothing at run time (ADR-0002)");
  for (const [name, version] of Object.entries(pkg.devDependencies)) assert.match(version, EXACT, name);
  const [major, minor] = pkg.devDependencies.typescript.split(".").map(Number);
  assert.ok(major > 5 || (major === 5 && minor >= 8), "erasableSyntaxOnly needs 5.8");
  assert.match(pkg.devDependencies["@types/node"], /^24\./, "TS-Q1: Node 24's declarations");
  // The lockfile is committed and pins the same versions.
  const lock = JSON.parse(read("package-lock.json"));
  for (const [name, version] of Object.entries(pkg.devDependencies)) assert.equal(lock.packages[`node_modules/${name}`].version, version, name);
});

test("TS-R1: node_modules/ is never committed", () => {
  assert.ok(read(".gitignore").split("\n").some((line) => /^\/?node_modules\/?$/.test(line.trim())));
});

test("TS-R2: tsconfig.json checks ops/**/*.ts strictly, emits nothing, and allows only what Node strips", () => {
  const { compilerOptions: options, include } = JSON.parse(read("tsconfig.json"));
  for (const key of ["strict", "noEmit", "erasableSyntaxOnly", "verbatimModuleSyntax", "allowImportingTsExtensions", "allowJs"]) assert.equal(options[key], true, key);
  assert.equal(options.checkJs, false);
  assert.equal(options.module.toLowerCase(), "nodenext");
  assert.equal(options.moduleResolution.toLowerCase(), "nodenext");
  // Node 24 runs ES2024; a newer target or lib would let tsc pass code Node may not run.
  const year = (value) => Number(String(value).toLowerCase().match(/^es(\d{4})/)?.[1]);
  assert.ok(year(options.target) <= 2024, `target ${options.target}`);
  assert.ok(options.lib?.length, "a lib Node 24 supports");
  for (const lib of options.lib) assert.ok(year(lib.split(".")[0]) <= 2024, `lib ${lib}`);
  assert.deepEqual(include, ["ops/**/*.ts"]);
});

/** The jobs of a GitHub workflow: name → its lines, from the two-space keys under `jobs:`. */
const jobsOf = (text) => {
  const lines = text.split("\n");
  const start = lines.indexOf("jobs:");
  const jobs = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    const name = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (name) jobs[(current = name[1])] = [];
    else if (current) jobs[current].push(line);
  }
  return jobs;
};

test("TS-R3: CI's typecheck job runs npm ci then the local tsc (npm run typecheck), and every job running the repo's code sets up the pinned Node", () => {
  const nodeVersion = JSON.parse(read("config/defaults.json")).node.version;
  const jobs = jobsOf(read(".github/workflows/ci.yml"));
  const typecheck = (jobs.typecheck ?? []).join("\n");
  assert.ok(jobs.typecheck, "a typecheck job");
  assert.doesNotMatch(typecheck, /^ {4}if:/m, "typecheck runs on PRs and on main");
  assert.match(typecheck, /run: npm ci\b/);
  // The local tsc only: `npx tsc` without the install would fetch an unrelated package named tsc (review).
  assert.match(typecheck, /run: npm run typecheck\b/);
  assert.doesNotMatch(typecheck, /npx tsc/);
  assert.equal(JSON.parse(read("package.json")).scripts.typecheck, "tsc");
  assert.ok(typecheck.indexOf("npm ci") < typecheck.indexOf("npm run typecheck"));
  for (const [name, lines] of Object.entries(jobs)) {
    const text = lines.join("\n");
    for (const uses of text.matchAll(/uses: ([^\s#]+)/g)) assert.match(uses[1], /@[0-9a-f]{40}$/, `${name}: ${uses[1]} pinned by SHA`);
    if (!/run: (node|npm|npx) /.test(text)) continue;
    assert.match(text, /uses: actions\/setup-node@[0-9a-f]{40}/, `${name} sets up Node`);
    assert.match(text, new RegExp(`node-version: ${nodeVersion.replaceAll(".", "\\.")}\\b`), `${name} runs node.version`);
  }
  assert.ok(jobs["commit-titles"], "commit-titles still there");
});

test("TS-R3: Mergify's merge protection requires typecheck, and its description names it", () => {
  const text = read(".mergify.yml");
  assert.match(text, /^ {6}- check-success = typecheck$/m);
  assert.match(text.match(/description: (.*)/)[1], /type/i);
});

test("TS-R4: node --test, with no pattern, finds and runs a *.test.ts file", () => {
  const dir = mkdtempSync(join(tmpdir(), "nbs-ts-find-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(dir, "found.test.ts"), `import { test } from "node:test";\ntest("found", () => {});\n`);
    // Without this runner's NODE_TEST_CONTEXT, the child reports on its own stdout (TAP: one line per count).
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap"], { cwd: dir, encoding: "utf8", env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /^# pass 1$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TS-D7, TS-R4: commit-title is TypeScript, its test with it, and no .mjs copy is left", () => {
  for (const path of ["ops/lib/commit-title.ts", "ops/lib/commit-title.test.ts"]) assert.ok(existsSync(`${REPO}${path}`), path);
  for (const path of ["ops/lib/commit-title.mjs", "ops/lib/commit-title.test.mjs"]) assert.ok(!existsSync(`${REPO}${path}`), path);
  assert.match(read("ops/check-commit-titles.mjs"), /from "\.\/lib\/commit-title\.ts"/);
});
