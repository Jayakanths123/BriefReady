export type ApiRequestSnapshot = {
  request: { id: string; title: string; currentVersion: number; createdAt: string };
  sources: Array<{ id: number; label: string; kind: "request" | "reply"; text: string; createdAt: string }>;
  items: Array<{
    id: number;
    ref: string;
    statement: string;
    status: "Confirmed" | "Unclear" | "Missing" | "Excluded";
    sourceLabel: string | null;
    quote: string | null;
    startOffset: number | null;
    endOffset: number | null;
    evidenceType: "quote" | "absence";
    rationale: string;
    flags: string[];
    risk: null | {
      s: number;
      t: number;
      c: number;
      d: number;
      total: number;
      band: "Low" | "Medium" | "High";
    };
    reviewState: "pending" | "edited" | "approved" | "rejected";
  }>;
  proposals: Array<{ id: number; kind: string; ref: string | null; state: string; payload: unknown }>;
  questions: Array<{ id: number; ref: string; text: string; rank: number; total: number; band: string }>;
  versions: Array<{ version: number; markdown: string; createdAt: string }>;
  currentVersion: number;
  activeRun: null | { id: string; state: string; toolCalls: number; inputTokens: number; outputTokens: number };
  injectionSuspected: boolean;
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "briefready",
      ...options?.headers,
    },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Request failed");
  return body as T;
}

export const briefReadyApi = {
  createRequest: (text: string, title?: string) =>
    api<{ requestId: string; sourceLabel: string; runId: string }>("/api/requests", {
      method: "POST",
      body: JSON.stringify({ text, title }),
    }),
  getRequest: (id: string) => api<ApiRequestSnapshot>(`/api/requests/${id}`),
  getRun: (runId: string) =>
    api<{ id: string; state: string; fallbackUsed: boolean; toolCalls: number; tokens: number; steps: unknown[] }>(
      `/api/runs/${runId}`,
    ),
  approveAll: (requestId: string, baseVersion: number) =>
    api<{ version: number; brief: string }>(`/api/requests/${requestId}/approve`, {
      method: "POST",
      body: JSON.stringify({ baseVersion, approveAll: true, decisions: [] }),
    }),
  approveProposals: (requestId: string, baseVersion: number, proposals: Array<{ id: number }>) =>
    api<{ version: number; brief: string }>(`/api/requests/${requestId}/approve`, {
      method: "POST",
      body: JSON.stringify({
        baseVersion,
        approveAll: false,
        decisions: proposals.map((proposal) => ({
          targetType: "proposal",
          id: proposal.id,
          action: "approve",
        })),
      }),
    }),
  reply: (requestId: string, text: string) =>
    api<{ sourceLabel: string; runId: string }>(`/api/requests/${requestId}/replies`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  getQuestions: (requestId: string) =>
    api<{ questions: Array<{ ref: string; text: string; rank: number; total: number; band: string }>; copyAllText: string }>(
      `/api/requests/${requestId}/questions`,
    ),
  getBrief: (requestId: string, version?: number) =>
    api<{ version: number; markdown: string; snapshot: unknown; createdAt: string }>(
      `/api/requests/${requestId}/brief${version ? `?version=${version}` : ""}`,
    ),
};
