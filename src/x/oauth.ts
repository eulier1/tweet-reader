import { AuthError } from "./errors.js";
import { readJson } from "./json.js";
import type { TokenSet } from "./types.js";

export const DEFAULT_SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "offline.access",
] as const;

const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

export function authorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  baseUrl?: string;
}): Promise<TokenSet> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    client_id: input.clientId,
  });
  return postToken({
    form,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    fetchImpl: input.fetchImpl,
    now: input.now,
    baseUrl: input.baseUrl,
  });
}

export async function refreshAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  baseUrl?: string;
}): Promise<TokenSet> {
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.clientId,
  });
  return postToken({
    form,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    fetchImpl: input.fetchImpl,
    now: input.now,
    baseUrl: input.baseUrl,
  });
}

async function postToken(input: {
  form: URLSearchParams;
  clientId: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  baseUrl?: string;
}): Promise<TokenSet> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const baseUrl = (input.baseUrl ?? "https://api.x.com").replace(/\/$/, "");
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  if (input.clientSecret)
    headers.set("authorization", basicAuth(input.clientId, input.clientSecret));

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/2/oauth2/token`, {
      method: "POST",
      headers,
      body: input.form.toString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    throw new AuthError(`Token request failed: ${message}`);
  }

  const body = (await readJson(response)) as TokenResponse | null;
  if (!response.ok || !body || typeof body !== "object") {
    const message =
      body && typeof body === "object" ? body.error_description || body.error : undefined;
    throw new AuthError(message || `Token request failed (${response.status})`);
  }
  return toTokenSet(body, (input.now ?? Date.now)());
}

function toTokenSet(body: TokenResponse, now: number): TokenSet {
  if (!body.access_token) {
    throw new AuthError(
      body.error_description || body.error || "Token response did not include an access token",
    );
  }
  const tokens: TokenSet = { accessToken: body.access_token };
  if (body.refresh_token) tokens.refreshToken = body.refresh_token;
  if (typeof body.expires_in === "number") tokens.expiresAt = now + body.expires_in * 1000;
  if (body.scope) tokens.scope = body.scope;
  return tokens;
}

function basicAuth(clientId: string, clientSecret: string): string {
  const raw = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  return `Basic ${btoa(raw)}`;
}
