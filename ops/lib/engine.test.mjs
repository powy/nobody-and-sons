import { test } from "node:test";
import assert from "node:assert/strict";
import { engineDigest, engineFolder, engineFolders, isEngineFile } from "./engine.mjs";
import { ENGINE_LINK } from "./layout.mjs";

test("HRLY-D4: the engine is ops/ without its tests, and config/'s JSON", () => {
  for (const path of ["ops/hourly.mjs", "ops/lib/to-review.mjs", "ops/gate/git-gate.mjs", "config/defaults.json", "config/hosts/box.json"]) assert.ok(isEngineFile(path), path);
  for (const path of ["ops/lib/to-review.test.mjs", "ops/lib/hourly.integration.mjs", "ops/lib/host-copy.testhost.mjs", "docs/design.md", "kit/x.mjs", "config/README.md", "ops/../etc/passwd"]) assert.ok(!isEngineFile(path), path);
});

test("HRLY-D4: the digest covers each file's path and content, in any listing order; the folder is named by it", () => {
  const a = engineDigest([{ path: "ops/a.mjs", content: "1" }, { path: "ops/b.mjs", content: "2" }]);
  assert.equal(a, engineDigest([{ path: "ops/b.mjs", content: "2" }, { path: "ops/a.mjs", content: "1" }]));
  assert.notEqual(a, engineDigest([{ path: "ops/a.mjs", content: "2" }, { path: "ops/b.mjs", content: "1" }]));
  assert.notEqual(a, engineDigest([{ path: "ops/a.mjs", content: "12" }, { path: "ops/b.mjs", content: "" }]));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(engineFolder(a), `/opt/nbs/engine-${a.slice(0, 16)}`);
  assert.equal(ENGINE_LINK, "/opt/nbs/engine");
});

test("HRLY-D4: the folders of a copy: every ancestor of every file, once, parents first", () => {
  assert.deepEqual(engineFolders(["ops/hourly.mjs", "ops/lib/a.mjs", "ops/lib/b.mjs", "config/hosts/box.json"]), ["config", "config/hosts", "ops", "ops/lib"]);
  assert.deepEqual(engineFolders([]), []);
});

test("TS-R6, TS-D9: the engine takes ops/'s TypeScript and the root package.json (its \"type\"), never a TypeScript test", () => {
  for (const path of ["ops/lib/commit-title.ts", "ops/x.ts", "package.json"]) assert.ok(isEngineFile(path), path);
  for (const path of ["ops/lib/a.test.ts", "ops/lib/a.integration.ts", "ops/lib/a.testhost.ts", "kit/x.ts", "ops/x.d.ts.map", "package-lock.json", "tsconfig.json", "node_modules/typescript/package.json", "ops/package.json.bak"]) assert.ok(!isEngineFile(path), path);
});
