import { authorizationUrl, exchangeAuthorizationCode } from "../x/oauth.js";
import { codeChallengeS256, generateCodeVerifier, randomToken } from "../x/pkce.js";
import type { TokenSet } from "../x/types.js";
import { listenForOAuthCallback } from "./callback.js";

export async function login(input: {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  scopes: string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
  onUrl: (url: string) => void;
}): Promise<TokenSet> {
  const state = randomToken();
  const verifier = generateCodeVerifier();
  const challenge = await codeChallengeS256(verifier);
  const url = authorizationUrl({
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    scopes: input.scopes,
    state,
    codeChallenge: challenge,
  });
  const callback = listenForOAuthCallback({
    redirectUri: input.redirectUri,
    state,
    timeoutMs: input.timeoutMs ?? 180_000,
  });
  try {
    await callback.listening;
    input.onUrl(url);
    const code = await callback.result;
    return await exchangeAuthorizationCode({
      code,
      codeVerifier: verifier,
      clientId: input.clientId,
      clientSecret: input.clientSecret,
      redirectUri: input.redirectUri,
      fetchImpl: input.fetch,
    });
  } catch (error) {
    callback.close();
    throw error;
  }
}
