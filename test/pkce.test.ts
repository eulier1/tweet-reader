import { describe, expect, it } from "vitest";
import { codeChallengeS256, generateCodeVerifier } from "../src/x/pkce.js";
import { safeEqual } from "../src/x/secret.js";

describe("PKCE", () => {
  it("matches the RFC 7636 S256 test vector", async () => {
    const challenge = await codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("creates an unpadded url-safe verifier", () => {
    const verifier = generateCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe("safeEqual", () => {
  it("accepts equal strings and rejects other strings", () => {
    expect(safeEqual("token", "token")).toBe(true);
    expect(safeEqual("token", "tokem")).toBe(false);
    expect(safeEqual("token", "token-longer")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});
