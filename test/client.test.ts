import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCredentials } from "../src/config/store.js";
import { loadSession, openClient } from "../src/session.js";
import { XClient } from "../src/x/client.js";
import { AuthError, XApiError } from "../src/x/errors.js";
import { jsonResponse, mockFetch, samplePost } from "./support.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("XClient", () => {
  it("reads a post with the user token and maps the author", async () => {
    const http = mockFetch((request) => {
      expect(request.url).toContain("https://api.x.com/2/tweets/100?");
      expect(request.headers.get("authorization")).toBe("Bearer user-token");
      expect(request.url).toContain("tweet.fields=created_at");
      return jsonResponse(samplePost);
    });
    const post = await new XClient({ accessToken: "user-token", fetch: http.fetch }).getPost("100");
    expect(post).toMatchObject({
      id: "100",
      text: "hello from x",
      author: { username: "ada", name: "Ada Lovelace" },
      metrics: { likes: 1, reposts: 2, replies: 3, quotes: 4 },
      url: "https://x.com/ada/status/100",
    });
  });

  it("uses a bearer token for search when no user token is stored", async () => {
    const http = mockFetch((request) => {
      expect(request.headers.get("authorization")).toBe("Bearer app-token");
      expect(request.url).toContain("query=from%3Aada");
      expect(request.url).toContain("max_results=10");
      return jsonResponse({ data: [samplePost.data], includes: samplePost.includes });
    });
    const posts = await new XClient({ bearerToken: "app-token", fetch: http.fetch }).searchRecent(
      "from:ada",
      1,
    );
    expect(posts).toHaveLength(1);
  });

  it("publishes a reply with the user token", async () => {
    const http = mockFetch((request) => {
      expect(request.method).toBe("POST");
      expect(JSON.parse(request.body ?? "{}")).toEqual({
        text: "reply",
        reply: { in_reply_to_tweet_id: "50" },
      });
      return jsonResponse({ data: { id: "77", text: "reply" } }, 201);
    });
    const post = await new XClient({ accessToken: "user-token", fetch: http.fetch }).createPost(
      "reply",
      "50",
    );
    expect(post.url).toBe("https://x.com/i/status/77");
  });

  it("refreshes once after a 401 and stores the rotated token", async () => {
    const dir = await mkdtemp(join(tmpdir(), "xread-"));
    directories.push(dir);
    const http = mockFetch((request) => {
      if (request.url.endsWith("/2/oauth2/token")) {
        return jsonResponse({
          access_token: "new-access",
          refresh_token: "new-refresh",
          expires_in: 7200,
        });
      }
      if (request.headers.get("authorization") === "Bearer old-access") {
        return jsonResponse({ detail: "Unauthorized" }, 401);
      }
      return jsonResponse(samplePost);
    });
    const session = await loadSession(dir, {});
    session.accessToken = "old-access";
    session.refreshToken = "old-refresh";
    session.clientId = "client";
    const client = await openClient(session, { fetch: http.fetch, now: () => 0 });
    const post = await client.getPost("100");
    expect(post.id).toBe("100");
    expect(http.calls.filter((call) => call.url.endsWith("/2/oauth2/token"))).toHaveLength(1);
    expect(await readCredentials(dir)).toMatchObject({
      accessToken: "new-access",
      refreshToken: "new-refresh",
    });
  });

  it("does not loop when the refreshed token is also rejected", async () => {
    const http = mockFetch((request) => {
      if (request.url.endsWith("/2/oauth2/token")) {
        return jsonResponse({
          access_token: "new-access",
          refresh_token: "new-refresh",
          expires_in: 7200,
        });
      }
      return jsonResponse({ title: "Unauthorized", detail: "Unauthorized" }, 401);
    });
    const client = new XClient({
      accessToken: "old",
      refreshToken: "refresh",
      clientId: "client",
      fetch: http.fetch,
    });
    await expect(client.me()).rejects.toBeInstanceOf(AuthError);
    expect(http.calls.filter((call) => call.url.endsWith("/2/oauth2/token"))).toHaveLength(1);
  });

  it("refreshes before the access token expires", async () => {
    const http = mockFetch((request) => {
      if (request.url.endsWith("/2/oauth2/token")) {
        return jsonResponse({ access_token: "fresh", expires_in: 7200 });
      }
      expect(request.headers.get("authorization")).toBe("Bearer fresh");
      return jsonResponse({ data: { id: "1", name: "Ada", username: "ada" } });
    });
    const client = new XClient({
      accessToken: "stale",
      refreshToken: "refresh",
      clientId: "client",
      expiresAt: 1_000,
      fetch: http.fetch,
      now: () => 1_000,
    });
    await expect(client.me()).resolves.toMatchObject({ username: "ada" });
  });

  it("surfaces rate-limit reset time", async () => {
    const http = mockFetch(() =>
      jsonResponse({ detail: "Too Many Requests" }, 429, { "x-rate-limit-reset": "1765000000" }),
    );
    const error = await new XClient({ bearerToken: "app", fetch: http.fetch })
      .getPost("100")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(XApiError);
    expect((error as XApiError).message).toMatch(/Rate limit resets at \d{4}-\d{2}-\d{2}T/);
    expect((error as XApiError).status).toBe(429);
  });

  it("refuses to post with only an app bearer token", async () => {
    const client = new XClient({ bearerToken: "app" });
    await expect(client.createPost("hi")).rejects.toBeInstanceOf(AuthError);
  });
});
