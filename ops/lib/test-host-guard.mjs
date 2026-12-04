// DEV-R6, DEV-D1: the tests that change the system (`*.testhost.mjs`) run only in a test-host VM, the one
// place provision-vm writes the marker. Anywhere else, the real host included, they refuse before any test.
import { observePath, readAccounts } from "./host.mjs";
import { TEST_HOST_MARKER } from "./layout.mjs";

/**
 * Why a test-host test must not run here, or null when it may (pure).
 * @param {{exists?: boolean, unreadable?: boolean, kind?: string, owner?: string}} marker the marker as
 *   observePath (host.mjs) sees it
 * @returns {string|null}
 */
export const testHostRefusal = (marker) => {
  const refuse = (why) =>
    `refusing to run: ${TEST_HOST_MARKER} ${why}. These tests change the system and run only in a test host ` +
    "(a VM provisioned with testHost, docs/specs/DEV-test-host-profile.md), never on the real host";
  if (marker.unreadable) return refuse("can't be checked");
  if (!marker.exists) return refuse("is missing");
  // provision-vm writes it as root (DEV-D4): anything else was not made by provision-vm.
  if (marker.kind !== "file" || marker.owner !== "root") return refuse(`is a ${marker.kind} owned by ${marker.owner}, not a file owned by root`);
  return null;
};

/** Throws unless this machine is a test host: call it at the top of every `*.testhost.mjs`, before any test. */
export const requireTestHost = () => {
  const refusal = testHostRefusal(observePath(TEST_HOST_MARKER, readAccounts()));
  if (refusal) throw new Error(refusal);
};

export { TEST_HOST_MARKER };
