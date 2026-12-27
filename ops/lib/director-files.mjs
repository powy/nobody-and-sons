// VM-R18, CMD-R16: the director's files in a VM (IMG-R14's VM_LAYER: its rules, its loop, its service, its launcher)
// compared with the factory's, by the hash of their content at their installed paths. Pure.
import { createHash } from "node:crypto";
import { VM_LAYER } from "./base-image-content.mjs";

/** VM-R18: where provision-vm records, in the VM, the factory commit whose director files it installed. */
export const DIRECTOR_FILES_STAMP = "/etc/nbs/director-files";

/** VM-R18, CMD-R16, VM-D16: the only form a hash read from a VM is taken in. */
export const HASH_VALUE = /^[0-9a-f]{64}$/;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/**
 * VM-R18: the hash of the director's files: each file's sha256sum line (`<hash>  <target>`), in VM_LAYER's order,
 * then hashed. The VM computes the same with directorFilesHashCommand.
 * @param {Array<{target: string, content: Buffer}>} files in VM_LAYER's order
 */
export const directorFilesHash = (files) => sha256(files.map((file) => `${sha256(file.content)}  ${file.target}\n`).join(""));

/**
 * VM-R18: the shell command that prints the hash of the director's files installed in the VM. A missing file prints
 * no line, so the hash differs; it never fails. Read-only. `layer`: the files, as VM_LAYER lists them (a test gives
 * its own).
 */
export const directorFilesHashCommand = (layer = VM_LAYER) => `sha256sum ${layer.map((file) => file.target).join(" ")} 2>/dev/null | sha256sum | cut -d ' ' -f 1`;
