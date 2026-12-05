import { describe, expect, it } from "vitest";
import type { Env, TokenCache } from "../worker/index.js";
import { handleRequest } from "../worker/index.js";
import { jsonResponse, mockFetch, samplePost } from "./support.js";

const env: Env = {
  API_TOKEN: "worker-secret",
  X_BEARER_TOKEN: "app-token",
  X_ACCESS_TOKEN: "user-token",
};

function call(
  path: string,
  init: RequestInit = {},
  environment: Env = env,
  cache: TokenCache = {},
) {
  const headers = new Headers(init.headers);
  if (!headers.has("authorization") && path !== "/health") {
    headers.set("authorization", "Bearer worker-secret");
  }
  return handleRequest(
    new Request(`https://worker.test${path}`, { ...init, headers }),
    environment,
    {
      cache,
    },
  );
}

describe("worker", () => {
  it("serves health without the API token", async () => {
    const response = await call("/health", {}, { API_TOKEN: undefined });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("fails closed when the worker token is missing", async () => {
    const response = await handleRequest(new Request("https://worker.test/v1/tweets/100"), {
      X_BEARER_TOKEN: "app-token",
    });
    expect(response.status).toBe(500);
  });

  it("rejects a missing or wrong bearer with the same status", async () => {
    const missing = await handleRequest(new Request("https://worker.test/v1/me"), env);
    const wrong = await call("/v1/me", { headers: { authorization: "Bearer wrong" } });
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await missing.json()).toEqual(await wrong.json());
  });

  it("reads a post and creates one", async () => {
    const http = mockFetch((request) => {
      if (request.method === "POST") {
        expect(JSON.parse(request.body ?? "{}")).toEqual({ text: "hello" });
        return jsonResponse({ data: { id: "77", text: "hello" } }, 201);
      }
      return jsonResponse(samplePost);
    });
    const cache: TokenCache = {};
    const read = await handleRequest(new Request("https://worker.test/v1/tweets/100"), env, {
      fetch: http.fetch,
      cache,
    });
    expect(read.status).toBe(401);

    const authed = await handleRequest(
      new Request("https://worker.test/v1/tweets/100", {
        headers: { authorization: "Bearer worker-secret" },
      }),
      env,
      { fetch: http.fetch, cache },
    );
    expect(authed.status).toBe(200);
    expect(await authed.json()).toMatchObject({ id: "100", author: { username: "ada" } });

    const created = await handleRequest(
      new Request("https://worker.test/v1/tweets", {
        method: "POST",
        headers: { authorization: "Bearer worker-secret", "content-type": "application/json" },
        body: JSON.stringify({ text: "hello" }),
      }),
      env,
      { fetch: http.fetch, cache },
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "77" });
  });

  it("persists a rotated refresh token in KV", async () => {
    const stored = new Map<string, string>();
    const kv = {
      async get(key: string, type: "json"): Promise<unknown> {
        expect(type).toBe("json");
        const raw = stored.get(key);
        return raw ? (JSON.parse(raw) as unknown) : null;
      },
      async put(key: string, value: string): Promise<void> {
        stored.set(key, value);
      },
    };
    const http = mockFetch((request) => {
      if (request.url.endsWith("/2/oauth2/token")) {
        return jsonResponse({ access_token: "rotated", refresh_token: "next", expires_in: 10 });
      }
      if (request.headers.get("authorization") === "Bearer stale") {
        return jsonResponse({ detail: "Unauthorized" }, 401);
      }
      return jsonResponse(samplePost);
    });
    const response = await handleRequest(
      new Request("https://worker.test/v1/tweets/100", {
        headers: { authorization: "Bearer worker-secret" },
      }),
      {
        API_TOKEN: "worker-secret",
        X_ACCESS_TOKEN: "stale",
        X_REFRESH_TOKEN: "old",
        X_CLIENT_ID: "client",
        TOKENS: kv,
      },
      { fetch: http.fetch, cache: {} },
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(stored.get("user") ?? "{}")).toMatchObject({
      accessToken: "rotated",
      refreshToken: "next",
    });
  });
});
