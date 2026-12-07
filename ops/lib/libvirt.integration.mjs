// Integration test of the base-image apply side (ops/lib/libvirt.mjs) that needs no VM, in a scratch folder.
// Prerequisites: qemu-img and xorriso on the PATH. No network: downloads come from a local HTTP server.
// The build VM itself (virt-install) is exercised by a real build: docs/runbooks/base-image.md.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyImageAction } from "./libvirt.mjs";

let scratch, server, baseUrl;
const body = Buffer.from("pretend this is a cloud image\n");
const sha256 = createHash("sha256").update(body).digest("hex");

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-image-"));
  server = createServer((_request, response) => response.end(body));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

test("IMG-R3: a download is kept, read-only, only when its checksum matches", async () => {
  const target = join(scratch, "upstream.img");
  await applyImageAction({ type: "downloadImage", url: `${baseUrl}/image`, sha256, target });
  assert.deepEqual(readFileSync(target), body);
  assert.equal(statSync(target).mode & 0o777, 0o444);
});

test("IMG-R3: a download with the wrong checksum leaves nothing behind", async () => {
  const target = join(scratch, "bad.img");
  await assert.rejects(applyImageAction({ type: "downloadImage", url: `${baseUrl}/image`, sha256: "0".repeat(64), target }), /checksum mismatch/);
  assert.equal(existsSync(target), false);
  assert.equal(existsSync(`${target}.part`), false);
});

test("IMG-R8: the seed ISO is a cidata volume holding user-data and meta-data", async () => {
  const dir = join(scratch, "seed");
  const iso = join(scratch, "seed.iso");
  await applyImageAction({ type: "writeSeed", dir, iso, userData: "#cloud-config\n", metaData: "instance-id: x\n" });
  const listing = execFileSync("xorriso", ["-indev", iso, "-pvd_info", "-ls", "/"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(listing, /Volume Id\s*:\s*cidata/);
  assert.match(listing, /user-data/);
  assert.match(listing, /meta-data/);
});

test("IMG-R5: the overlay is backed by the upstream qcow2 image", async () => {
  const backing = join(scratch, "backing.qcow2");
  execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", backing, "1G"]);
  const path = join(scratch, "overlay.qcow2");
  await applyImageAction({ type: "createOverlay", backing, path, sizeGiB: 2 });
  const info = JSON.parse(execFileSync("qemu-img", ["info", "--output=json", path], { encoding: "utf8" }));
  assert.equal(info["backing-filename"], backing);
  assert.equal(info["virtual-size"], 2 * 1024 ** 3);
});

test("IMG-R5, R18: without the success line on the status disk, nothing is published and no .failed copy is made (the build's cleanup removes its files)", async () => {
  const overlay = join(scratch, "nbs-base-x.build.qcow2");
  const statusDisk = join(scratch, "nbs-base-x.status.raw");
  writeFileSync(overlay, "disk");
  writeFileSync(statusDisk, Buffer.concat([Buffer.from("NBS-BUILD-FAILED line 42\n"), Buffer.alloc(4096)]));
  const target = join(scratch, "nbs-base-x.qcow2");
  await assert.rejects(
    applyImageAction({ type: "publishImage", overlay, statusDisk, successMarker: "NBS-BUILD-OK", target, manifestPath: join(scratch, "m.json"), manifest: {}, pool: "unused" }),
    /NBS-BUILD-FAILED line 42/,
  );
  assert.equal(existsSync(target), false);
  assert.equal(existsSync(join(scratch, "nbs-base-x.build.failed.qcow2")), false);
  assert.equal(existsSync(join(scratch, "nbs-base-x.status.failed.raw")), false);
});

test("IMG-R3: an image already in the pool is accepted only if it still matches its checksum", async () => {
  const path = join(scratch, "upstream.img");
  await applyImageAction({ type: "verifyImage", path, sha256 });
  writeFileSync(join(scratch, "tampered.img"), "something else");
  await assert.rejects(applyImageAction({ type: "verifyImage", path: join(scratch, "tampered.img"), sha256 }), /does not match its pinned SHA-256/);
});
