// The pool's lock (PRN-R3): builds, prunes and VM creations in one pool exclude each other. Same scheme as the hourly
// service's lock (HRLY-R2, HRLY-D3): written whole, linked to its name, stale when its process is gone.

/** The lock's name in the pool's folder. */
export const POOL_LOCK = "nbs-pool.lock";

/** Takes the pool's lock for `what` (a script's name), or names the live run holding it. */
export const takePoolLock = (poolPath, what, now) => {
  throw new Error("not implemented");
};

/** Releases the lock if this process holds it. */
export const releasePoolLock = (poolPath) => {
  throw new Error("not implemented");
};
