import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGitConfigList, parseGroup, parseOsRelease, parsePasswd, parseShells } from "./system-files.mjs";

test("parsePasswd reads name, ids, home and shell", () => {
  assert.deepEqual(parsePasswd("root:x:0:0:root:/root:/bin/bash\nfactory:x:998:998::/var/lib/factory:/usr/bin/git-shell\n"), [
    { name: "root", uid: 0, gid: 0, home: "/root", shell: "/bin/bash" },
    { name: "factory", uid: 998, gid: 998, home: "/var/lib/factory", shell: "/usr/bin/git-shell" },
  ]);
});

test("parseGroup reads members, empty or not", () => {
  assert.deepEqual(parseGroup("factory:x:998:\nkvm:x:993:alice,bob\n"), [
    { name: "factory", gid: 998, members: [] },
    { name: "kvm", gid: 993, members: ["alice", "bob"] },
  ]);
});

test("HOST-R3: parseOsRelease reads ID and ID_LIKE, quoted or not", () => {
  assert.deepEqual(parseOsRelease('NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\n'), { id: "ubuntu", idLike: ["debian"] });
  assert.deepEqual(parseOsRelease('ID="rhel"\nID_LIKE="fedora centos"\n'), { id: "rhel", idLike: ["fedora", "centos"] });
  assert.deepEqual(parseOsRelease("ID=debian\n"), { id: "debian", idLike: [] });
});

test("HOST-R4: parseShells skips comments", () => {
  assert.deepEqual(parseShells("# /etc/shells\n/bin/sh\n/bin/bash\n"), ["/bin/sh", "/bin/bash"]);
});

test("HOST-R8: parseGitConfigList keeps values with = and multi-valued keys", () => {
  const config = parseGitConfigList("core.bare=true\ncredential.https://github.com.helper=!f() { x=1; }; f\nremote.origin.fetch=a\nremote.origin.fetch=b\n");
  assert.deepEqual(config.get("credential.https://github.com.helper"), ["!f() { x=1; }; f"]);
  assert.deepEqual(config.get("remote.origin.fetch"), ["a", "b"]);
  assert.deepEqual(config.get("core.bare"), ["true"]);
});
