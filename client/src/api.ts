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

export type ApiAvailability = "retrying" | "down" | "ok";

const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);
const MAX_ATTEMPTS = 5;

let availabilityHandler: ((state: ApiAvailability) => void) | null = null;

export function setApiAvailabilityHandler(handler: ((state: ApiAvailability) => void) | null) {
  availabilityHandler = handler;
}

function backoffMs(attempt: number) {
  return Math.min(400 * 2 ** attempt, 4000) + Math.floor(Math.random() * 150);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request<T>(
  path: string,
  schema: RuntimeSchema<T>,
  options?: RequestInit,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(path, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "briefready",
          ...options?.headers,
        },
      });
    } catch {
      if (attempt + 1 >= MAX_ATTEMPTS) {
        availabilityHandler?.("down");
        throw new ApiClientError(
          "Can't reach the API. Check that the server is running, then retry.",
          "API_UNREACHABLE",
          0,
        );
      }
      availabilityHandler?.("retrying");
      await sleep(backoffMs(attempt));
      continue;
    }

    if (response.status === 204) {
      availabilityHandler?.("ok");
      return undefined as T;
    }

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
      if (RETRYABLE_STATUSES.has(response.status) && attempt + 1 < MAX_ATTEMPTS) {
        availabilityHandler?.("retrying");
        await sleep(backoffMs(attempt));
        continue;
      }
      if (RETRYABLE_STATUSES.has(response.status)) availabilityHandler?.("down");
      throw new ApiClientError(
        error?.message ?? "Request failed",
        error?.code ?? "INTERNAL",
        response.status,
      );
    }
    availabilityHandler?.("ok");
    return schema.parse(body);
  }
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
  deleteRequest: (requestId: string) =>
    request(
      `/api/requests/${encodeURIComponent(requestId)}`,
      { parse: () => undefined },
      { method: "DELETE" },
    ),
};
