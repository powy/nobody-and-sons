// The VM side of the log copy (spec docs/specs/HRLY-hourly-service.md, HRLY-R9, HRLY-D7): the only command factory's
// per-VM key may run in the VM. Pure text; provision-vm installs it.

/** What the VM's nbs-log-serve answers to `check`: the rotation's test login (HRLY-D6) waits for exactly this line. */
export const LOG_SERVE_CHECK_ANSWER = "nbs-log-serve ok";
