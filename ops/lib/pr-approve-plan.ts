import type { BatchFacts } from "./pr-check-plan.ts";
import type { PlanEntry, SendPlan } from "./pr-send-plan.ts";

export type PresentState = Pick<BatchFacts, "tips" | "nothing" | "pullRequests" | "checks" | "vmWork"> & { main: string | null; entries: PlanEntry[] };
export const readSendPlan = (_text: string, _options: { digest: string; project: string; now: number }): { plan: SendPlan } | { error: string } => ({ error: "not built" });
export const planDifferences = (_plan: SendPlan, _present: PresentState): string[] => ["not built"];
