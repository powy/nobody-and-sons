// DEV-R6, DEV-D1: the tests that change the system (`*.testhost.mjs`) run only in a test-host VM, the one
// place provision-vm writes the marker. Anywhere else, the real host included, they refuse before any test.
import { TEST_HOST_MARKER } from "./layout.mjs";

/**
 * Why a test-host test must not run here, or null when it may (pure).
 * @param {{exists?: boolean, unreadable?: boolean, kind?: string, owner?: string}} marker the marker as
 *   observePath (host.mjs) sees it
 * @returns {string|null}
 */
export const testHostRefusal = (marker) => {
  throw new Error("not implemented");
};

/** Throws unless this machine is a test host: call it at the top of every `*.testhost.mjs`, before any test. */
export const requireTestHost = () => {
  throw new Error("not implemented");
};

export { TEST_HOST_MARKER };
