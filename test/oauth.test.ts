import { describe, expect, it } from "vitest";
import { authorizationUrl, exchangeAuthorizationCode, refreshAccessToken } from "../src/x/oauth.js";
import { jsonResponse, mockFetch } from "./support.js";

describe("authorizationUrl", () => {
  it("asks for an S256 code and the requested scopes", () => {
    const url = new URL(
      authorizationUrl({
        clientId: "client",
        redirectUri: "http://127.0.0.1:8976/callback",
        scopes: ["tweet.read", "offline.access"],
        state: "state",
        codeChallenge: "challenge",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("tweet.read offline.access");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:8976/callback");
  });
});

describe("token endpoint", () => {
  it("exchanges an authorization code for tokens", async () => {
    const http = mockFetch((request) => {
      expect(request.url).toBe("https://api.x.com/2/oauth2/token");
      expect(request.headers.get("authorization")).toBe(
        `Basic ${btoa(`${encodeURIComponent("client")}:${encodeURIComponent("secret")}`)}`,
      );
      const form = new URLSearchParams(request.body);
      expect(form.get("grant_type")).toBe("authorization_code");
      expect(form.get("code_verifier")).toBe("verifier");
      expect(form.get("client_id")).toBe("client");
      return jsonResponse({
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 7200,
        scope: "tweet.read",
      });
    });

    const tokens = await exchangeAuthorizationCode({
      code: "code",
      codeVerifier: "verifier",
      clientId: "client",
      clientSecret: "secret",
      redirectUri: "http://127.0.0.1:8976/callback",
      fetchImpl: http.fetch,
      now: () => 1_000,
    });
    expect(tokens).toEqual({
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: 1_000 + 7_200_000,
      scope: "tweet.read",
    });
  });

  it("refreshes an access token", async () => {
    const http = mockFetch(() =>
      jsonResponse({ access_token: "next", refresh_token: "rotated", expires_in: 10 }),
    );
    const tokens = await refreshAccessToken({
      refreshToken: "old",
      clientId: "client",
      fetchImpl: http.fetch,
      now: () => 0,
    });
    expect(tokens.accessToken).toBe("next");
    expect(tokens.refreshToken).toBe("rotated");
    expect(http.calls[0]?.headers.get("authorization")).toBeNull();
  });
});
