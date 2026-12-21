import { afterEach, describe, expect, it, vi } from "vitest";
import {
  briefReadyApi,
  setApiAvailabilityHandler,
  ApiClientError,
  type ApiAvailability,
} from "../../client/src/api.js";
import { engineLabel, runProblemMessage } from "../../client/src/runDisplay.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  setApiAvailabilityHandler(null);
});

describe("client API retry", () => {
  it("retries a network error then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({ requests: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const states: ApiAvailability[] = [];
    setApiAvailabilityHandler((state) => states.push(state));

    const result = await briefReadyApi.listRequests();
    expect(result.requests).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(states).toContain("retrying");
    expect(states.at(-1)).toBe("ok");
  });

  it("retries 503 then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: "INTERNAL", message: "down" } }, 503))
      .mockResolvedValueOnce(jsonResponse({ requests: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await briefReadyApi.listRequests();
    expect(result.requests).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after five attempts with a friendly error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    const states: ApiAvailability[] = [];
    setApiAvailabilityHandler((state) => states.push(state));

    const failure = await briefReadyApi.listRequests().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiClientError);
    expect((failure as ApiClientError).code).toBe("API_UNREACHABLE");
    expect((failure as ApiClientError).message).toContain("Can't reach the API");
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(states.at(-1)).toBe("down");
  }, 30000);

  it("does not retry client errors", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValue(jsonResponse({ error: { code: "VALIDATION_ERROR", message: "bad" } }, 400));
    vi.stubGlobal("fetch", fetchMock);

    const failure = await briefReadyApi.listRequests().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiClientError);
    expect((failure as ApiClientError).status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("run display mapping", () => {
  it("labels rules engine runs", () => {
    expect(engineLabel({ state: "succeeded", engine: "rules", provider: "rules", model: "rules-1.0" }))
      .toBe("rules mode (no AI)");
  });

  it("labels AI runs with provider and model", () => {
    expect(engineLabel({ state: "succeeded", engine: "ai", provider: "gemini", model: "gemini-helium" }))
      .toBe("AI: gemini · gemini-helium");
  });

  it("prefers the root-cause hint over the internal error code", () => {
    const message = runProblemMessage({
      state: "failed",
      errorCode: "AGENT_STEP_LIMIT",
      rootCause: { hint: "The AI provider rejected the key. Check GEMINI_API_KEY on the server." },
    });
    expect(message).toContain("GEMINI_API_KEY");
    expect(message).not.toContain("AGENT_STEP_LIMIT");
  });

  it("maps known error codes to plain language", () => {
    expect(runProblemMessage({ state: "partial", errorCode: "AGENT_STEP_LIMIT" }))
      .toContain("used all its steps");
    expect(runProblemMessage({ state: "failed", errorCode: null }))
      .toContain("did not complete");
  });
});
