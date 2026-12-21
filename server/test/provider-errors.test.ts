import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyProviderError,
  providerErrorFromResponse,
  ProviderError,
} from "../src/llm/errors.js";
import { withRetry } from "../src/llm/retry.js";

const servers: Server[] = [];

async function fakeProvider(
  handler: (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void,
) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  ));
});

describe("provider failure classification", () => {
  it.each([
    [401, "AUTH"],
    [403, "AUTH"],
    [404, "MODEL_NOT_FOUND"],
    [400, "BAD_REQUEST"],
    [429, "RATE_LIMITED"],
    [500, "PROVIDER_5XX"],
  ] as const)("classifies HTTP %i as %s from a local fake provider", async (status, code) => {
    const url = await fakeProvider((_request, response) => {
      response.writeHead(status, status === 429 ? { "Retry-After": "0" } : {}).end("synthetic provider failure");
    });
    await expect(withRetry(async () => {
      const response = await fetch(url);
      if (!response.ok) throw providerErrorFromResponse(response, "gemini", "fake-model");
      return "ok";
    }, 0)).rejects.toMatchObject({
      rootCause: { code, httpStatus: status, provider: "gemini", model: "fake-model" },
    });
  });

  it.each([
    [401, "AUTH"],
    [403, "AUTH"],
    [404, "MODEL_NOT_FOUND"],
    [400, "BAD_REQUEST"],
  ] as const)("fails fast for non-retryable HTTP %i (%s)", async (status, code) => {
    let attempts = 0;
    const url = await fakeProvider((_request, response) => {
      attempts += 1;
      response.writeHead(status).end("synthetic provider failure");
    });

    await expect(withRetry(async () => {
      const response = await fetch(url);
      if (!response.ok) throw providerErrorFromResponse(response, "gemini", "fake-model");
      return "ok";
    }, 2)).rejects.toMatchObject({
      rootCause: { code, httpStatus: status, provider: "gemini", model: "fake-model" },
    });
    expect(attempts).toBe(1);
  });

  it("honours Retry-After for 429 and retries", async () => {
    let attempts = 0;
    const url = await fakeProvider((_request, response) => {
      attempts += 1;
      if (attempts === 1) response.writeHead(429, { "Retry-After": "1" }).end();
      else response.writeHead(200).end();
    });
    const started = Date.now();

    await expect(withRetry(async () => {
      const response = await fetch(url);
      if (!response.ok) throw providerErrorFromResponse(response, "gemini", "fake-model");
      return "ok";
    }, 1)).resolves.toBe("ok");

    expect(attempts).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it("classifies a local timeout and retries once", async () => {
    let attempts = 0;
    const url = await fakeProvider((_request, response) => {
      attempts += 1;
      if (attempts === 1) {
        setTimeout(() => response.writeHead(200).end(), 50);
      } else {
        response.writeHead(200).end();
      }
    });

    const result = await withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), attempts === 0 ? 10 : 5000);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw providerErrorFromResponse(response, "gemini", "fake-model");
        return "ok";
      } catch (error) {
        throw classifyProviderError(error, "gemini", "fake-model");
      } finally {
        clearTimeout(timeout);
      }
    }, 1);

    expect(result).toBe("ok");
    expect(attempts).toBe(2);
  });

  it("maps provider schema, malformed tool, and content safety failures", () => {
    expect(classifyProviderError(Object.assign(new Error("bad schema"), { name: "ZodError" }), "gemini", "m")
      .rootCause.code).toBe("SCHEMA_INVALID");
    expect(classifyProviderError(new SyntaxError("invalid tool JSON"), "gemini", "m")
      .rootCause.code).toBe("TOOL_MALFORMED");
    expect(classifyProviderError(new Error("safety policy blocked output"), "gemini", "m")
      .rootCause.code).toBe("CONTENT_BLOCKED");
  });

  it("keeps failure details sanitized", () => {
    const error = providerErrorFromResponse(
      new Response("do not retain this body", { status: 401 }),
      "gemini",
      "fake-model",
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect(JSON.stringify(error.rootCause)).not.toContain("do not retain this body");
    expect(JSON.stringify(error.rootCause)).not.toContain("secret");
  });
});
