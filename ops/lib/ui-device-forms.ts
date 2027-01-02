// RMT-R7: the tokens of the forms a paired device gets, each made for that device and that form.

/** What tells one form of the pages from another: its action and the project it names, or the real run it starts. */
export type Form = { action?: string; target?: string; real?: string };

/** The token of each form in a device's pages. */
export const deviceFormTokens = (_key: Uint8Array, _device: string) => (_form: Form): string => "";

/** Whether the fields sent hold the token made for this device and this very form. */
export const isDeviceForm = (_key: Uint8Array, _device: string, _fields: Form & { token?: string }): boolean => false;
