import { DEFAULT_REDIRECT_URI } from "./config/paths.js";
import { readConfig, readCredentials, writeCredentials } from "./config/store.js";
import type { ClientOptions, XClient } from "./x/client.js";
import { XClient as Client } from "./x/client.js";
import type { TokenSet } from "./x/types.js";

export type Session = {
  configDir: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  bearerToken?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenSource: "env" | "file" | "none";
};

export async function loadSession(dir: string, env: NodeJS.ProcessEnv): Promise<Session> {
  const config = (await readConfig(dir)) ?? {};
  const fileTokens = await readCredentials(dir);
  const envAccess = first(env, ["XREAD_ACCESS_TOKEN", "X_ACCESS_TOKEN"]);
  const session: Session = {
    configDir: dir,
    redirectUri: first(env, ["XREAD_REDIRECT_URI"]) ?? config.redirectUri ?? DEFAULT_REDIRECT_URI,
    tokenSource: envAccess ? "env" : fileTokens ? "file" : "none",
  };
  assign(session, "clientId", first(env, ["XREAD_CLIENT_ID", "X_CLIENT_ID"]) ?? config.clientId);
  assign(
    session,
    "clientSecret",
    first(env, ["XREAD_CLIENT_SECRET", "X_CLIENT_SECRET"]) ?? config.clientSecret,
  );
  assign(
    session,
    "bearerToken",
    first(env, ["XREAD_BEARER_TOKEN", "X_BEARER_TOKEN"]) ?? config.bearerToken,
  );
  if (envAccess) {
    session.accessToken = envAccess;
    assign(session, "refreshToken", first(env, ["XREAD_REFRESH_TOKEN", "X_REFRESH_TOKEN"]));
  } else if (fileTokens) {
    session.accessToken = fileTokens.accessToken;
    assign(session, "refreshToken", fileTokens.refreshToken);
    if (fileTokens.expiresAt !== undefined) session.expiresAt = fileTokens.expiresAt;
    assign(session, "scope", fileTokens.scope);
  }
  return session;
}

export function sessionClientOptions(
  session: Session,
  extras: Pick<ClientOptions, "fetch" | "now" | "onToken">,
): ClientOptions {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    clientId: session.clientId,
    clientSecret: session.clientSecret,
    bearerToken: session.bearerToken,
    scope: session.scope,
    ...extras,
  };
}

export async function openClient(
  session: Session,
  extras: Pick<ClientOptions, "fetch" | "now">,
): Promise<XClient> {
  return new Client(
    sessionClientOptions(session, {
      ...extras,
      onToken: async (tokens: TokenSet) => {
        await writeCredentials(session.configDir, tokens);
      },
    }),
  );
}

export function first(env: NodeJS.ProcessEnv, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

function assign<K extends "clientId" | "clientSecret" | "bearerToken" | "refreshToken" | "scope">(
  session: Session,
  key: K,
  value: string | undefined,
): void {
  if (value !== undefined) session[key] = value;
}
