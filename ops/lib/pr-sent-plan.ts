export type SentBranch = { branch: string; tip: string; base: string; pullRequest: number | null };
export type SentRecord = { at: string; kind: "send"; project: string; approved: string; branches: readonly SentBranch[]; result: "sent" | "partial" | "failed" };
export const sentLine = (_record: SentRecord): string => "not built";
export const sendResult = (_ok: boolean, _reached: SentBranch[]): string => "not built";
export const approvedAt = (_log: string, _digest: string): string | null => "not built";
