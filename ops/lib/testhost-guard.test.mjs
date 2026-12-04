import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { testHostRefusal } from "./testhost-guard.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const MARKER = { exists: true, kind: "file", owner: "root", group: "root", mode: 0o644 };

test("DEV-R6: without the marker, a test-host test refuses and says why", () => {
  const refusal = testHostRefusal({ exists: false });
  assert.match(refusal, /\/etc\/nbs\/test-host/);
  assert.match(refusal, /test host/i);
});

test("DEV-R6: a marker that isn't a regular file owned by root is refused", () => {
  for (const marker of [{ unreadable: true }, { ...MARKER, kind: "dir" }, { ...MARKER, kind: "symlink" }, { ...MARKER, owner: "agent" }]) {
    assert.equal(typeof testHostRefusal(marker), "string", JSON.stringify(marker));
  }
});

test("DEV-R6: with the marker, the test runs", () => {
  assert.equal(testHostRefusal(MARKER), null);
});

// Every *.testhost.mjs of the repo, outside node_modules and .git.
const testHostFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testHostFiles(path);
    return entry.name.endsWith(".testhost.mjs") ? [relative(REPO, path)] : [];
  });

// node --test's default patterns (Node 24 docs) and the integration tests' pattern (AGENTS.md).
const OTHER_PATTERNS = [
  "**/*.test.{cjs,mjs,js}",
  "**/*-test.{cjs,mjs,js}",
  "**/*_test.{cjs,mjs,js}",
  "**/test-*.{cjs,mjs,js}",
  "**/test.{cjs,mjs,js}",
  "**/test/**/*.{cjs,mjs,js}",
  "**/*.integration.mjs",
];

test("DEV-R6: test-host files and their guard match neither node --test's default patterns nor *.integration.mjs", () => {
  const files = testHostFiles(REPO);
  assert.ok(files.length > 0, "no *.testhost.mjs found");
  for (const file of [...files, "ops/lib/testhost-guard.mjs"]) {
    for (const pattern of OTHER_PATTERNS) assert.equal(matchesGlob(file, pattern), false, `${file} matches ${pattern}`);
  }
});

test("DEV-R6: every test-host file calls requireTestHost() before its first test", () => {
  for (const file of testHostFiles(REPO)) {
    const text = readFileSync(join(REPO, file), "utf8");
    const guard = text.search(/^requireTestHost\(\);$/m);
    const firstTest = text.search(/^(test|it|describe|suite|before|beforeEach|after|afterEach|step)\(/m);
    assert.ok(guard >= 0, `${file}: no top-level requireTestHost();`);
    assert.ok(firstTest === -1 || guard < firstTest, `${file}: requireTestHost() comes after a test`);
  }
});
