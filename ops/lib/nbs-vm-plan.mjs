// Pure core of nbs start and nbs stop (CMD-R7, CMD-R8, CMD-R10). Stubs until CMD-S3 is built.
export const MEMORY_MARGIN_MIB = 0;
export const directorSession = () => "";
export const parseMemAvailableKiB = () => undefined;
export const memoryStop = () => undefined;
export const planStartHost = () => ({ stops: [], actions: [], notes: [] });
export const parseVmProbe = () => ({ ok: false, value: {} });
export const planStartVm = () => ({ stops: [], actions: [], notes: [] });
export const vmProbeScript = () => "push";
