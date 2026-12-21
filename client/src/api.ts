import {
  ApproveResponseSchema,
  BriefResponseSchema,
  CreateRequestResponseSchema,
  ItemHistoryResponseSchema,
  QuestionSchema,
  ReplyResponseSchema,
  RequestListSchema,
  RequestSnapshotSchema,
  RunResponseSchema,
  type AgentStep,
  type ApproveRequest,
  type BriefResponse,
  type Item,
  type RequestSnapshot,
  type RunResponse,
} from "@briefready/shared";

export type ApiRequestSnapshot = RequestSnapshot;
export type ApiRun = RunResponse & { steps: AgentStep[] };
export type ApiBrief = BriefResponse;

type RuntimeSchema<T> = { parse(value: unknown): T };

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function request<T>(
  path: string,
  schema: RuntimeSchema<T>,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "briefready",
      ...options?.headers,
    },
  });
  if (response.status === 204) return undefined as T;

  const responseText = await response.text();
  let body: unknown;
  try {
    body = responseText ? JSON.parse(responseText) as unknown : {};
  } catch {
    body = {};
  }
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && "error" in body
      ? (body as { error?: { code?: string; message?: string } }).error
      : undefined;
    throw new ApiClientError(
      error?.message ?? "Request failed",
      error?.code ?? "INTERNAL",
      response.status,
    );
  }
  return schema.parse(body);
}

const QuestionsResponseSchema = {
  parse(value: unknown) {
    const body = value as { questions: unknown; copyAllText: unknown };
    return {
      questions: QuestionSchema.array().parse(body.questions),
      copyAllText: String(body.copyAllText),
    };
  },
};

const RetryResponseSchema = {
  parse(value: unknown) {
    const body = value as { runId?: unknown };
    if (typeof body.runId !== "string") throw new Error("Invalid retry response");
    return { runId: body.runId };
  },
};

export const briefReadyApi = {
  createRequest: (text: string, title?: string) =>
    request("/api/requests", CreateRequestResponseSchema, {
      method: "POST",
      body: JSON.stringify({ text, title }),
    }),
  listRequests: () => request("/api/requests", RequestListSchema),
  getRequest: (id: string) =>
    request(`/api/requests/${encodeURIComponent(id)}`, RequestSnapshotSchema),
  getRun: (runId: string) =>
    request(`/api/runs/${encodeURIComponent(runId)}`, RunResponseSchema),
  approve: (requestId: string, body: ApproveRequest) =>
    request(`/api/requests/${encodeURIComponent(requestId)}/approve`, ApproveResponseSchema, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  approveAll: (requestId: string, baseVersion: number) =>
    briefReadyApi.approve(requestId, { baseVersion, approveAll: true, decisions: [] }),
  approveProposals: (requestId: string, baseVersion: number, ids: Array<string | number>) =>
    briefReadyApi.approve(requestId, {
      baseVersion,
      approveAll: false,
      decisions: ids.map((id) => ({ targetType: "proposal", id, action: "approve" })),
    }),
  reply: (requestId: string, text: string) =>
    request(`/api/requests/${encodeURIComponent(requestId)}/replies`, ReplyResponseSchema, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  getQuestions: (requestId: string) =>
    request(`/api/requests/${encodeURIComponent(requestId)}/questions`, QuestionsResponseSchema),
  getBrief: (requestId: string, version?: number) =>
    request(
      `/api/requests/${encodeURIComponent(requestId)}/brief${version ? `?version=${version}` : ""}`,
      BriefResponseSchema,
    ),
  getItemHistory: async (requestId: string, ref: string): Promise<Item[]> =>
    (await request(
      `/api/requests/${encodeURIComponent(requestId)}/items/${encodeURIComponent(ref)}/history`,
      ItemHistoryResponseSchema,
    )).items,
  retryRun: (requestId: string) =>
    request(`/api/requests/${encodeURIComponent(requestId)}/runs/retry`, RetryResponseSchema, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  deleteRequest: async (requestId: string): Promise<void> => {
    const response = await fetch(`/api/requests/${encodeURIComponent(requestId)}`, {
      method: "DELETE",
      headers: { "X-Requested-With": "briefready" },
    });
    if (!response.ok) {
      const body = await response.json() as { error?: { code?: string; message?: string } };
      throw new ApiClientError(
        body.error?.message ?? "Request failed",
        body.error?.code ?? "INTERNAL",
        response.status,
      );
    }
  },
};
