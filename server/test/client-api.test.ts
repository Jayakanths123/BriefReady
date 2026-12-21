import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, listRequests } from "../../client/lib/api.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("client API retry", () => {
  it("retries a network error then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse({ requests: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listRequests()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry client errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ error: { code: "NOT_FOUND", message: "Request not found" } }, 404),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(listRequests()).rejects.toMatchObject({
      name: "ApiClientError",
      status: 404,
      message: "Request not found",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after five attempts with a friendly error", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    const pending = listRequests();
    const assertion = expect(pending).rejects.toBeInstanceOf(ApiClientError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("retries 503 then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: "X", message: "boom" } }, 503))
      .mockResolvedValueOnce(jsonResponse({ requests: [{ id: "a", title: "t", currentVersion: 0 }] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listRequests()).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
