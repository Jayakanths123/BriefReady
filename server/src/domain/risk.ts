import type { RiskScore } from "../../../shared/dist/schemas.js";

export type RiskDimensions = {
  s: 0 | 1 | 2;
  t: 0 | 1 | 2;
  c: 0 | 1 | 2;
  d: 0 | 1 | 2;
  reasons: { s: string; t: string; c: string; d: string };
};

export function validateRisk(input: RiskDimensions): RiskScore | null {
  const dimensions = [input.s, input.t, input.c, input.d];
  if (!dimensions.every((value) => Number.isInteger(value) && value >= 0 && value <= 2)) return null;
  if (!Object.values(input.reasons).every((reason) => reason.trim().length >= 8)) return null;
  const total = input.s + input.t + input.c + input.d;
  const band = total <= 2 ? "Low" : total <= 5 ? "Medium" : "High";
  return {
    s: input.s,
    t: input.t,
    c: input.c,
    d: input.d,
    total,
    band,
    reasons: input.reasons,
  };
}

export function rankItems<T extends { ref: string; risk: RiskScore | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ar = a.risk;
    const br = b.risk;
    if (!ar && br) return 1;
    if (ar && !br) return -1;
    if (!ar && !br) return numericRef(a.ref) - numericRef(b.ref);
    if (ar!.total !== br!.total) return br!.total - ar!.total;
    if (ar!.t !== br!.t) return br!.t - ar!.t;
    return numericRef(a.ref) - numericRef(b.ref);
  });
}

function numericRef(ref: string): number {
  return Number(ref.replace(/^R/, "")) || Number.MAX_SAFE_INTEGER;
}
