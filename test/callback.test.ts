import { describe, expect, it } from "vitest";
import { listenForOAuthCallback } from "../src/auth/callback.js";
import { AuthError } from "../src/x/errors.js";
import { freePort } from "./support.js";

describe("OAuth callback", () => {
  it("returns the code when the state matches", async () => {
    const port = await freePort();
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const callback = listenForOAuthCallback({ redirectUri, state: "state", timeoutMs: 2_000 });
    await callback.listening;
    const response = await fetch(`${redirectUri}?code=abc&state=state`);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("abc");
    await expect(callback.result).resolves.toBe("abc");
  });

  it("rejects a mismatched state", async () => {
    const port = await freePort();
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const callback = listenForOAuthCallback({ redirectUri, state: "state", timeoutMs: 2_000 });
    await callback.listening;
    await fetch(`${redirectUri}?code=abc&state=other`);
    await expect(callback.result).rejects.toBeInstanceOf(AuthError);
  });

  it("refuses a public redirect host", () => {
    expect(() =>
      listenForOAuthCallback({
        redirectUri: "https://example.com/callback",
        state: "state",
        timeoutMs: 1_000,
      }),
    ).toThrow(/localhost/);
  });
});
