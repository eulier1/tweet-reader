import { XClient } from "../src/x/client.js";
import { AuthError, UsageError, XApiError } from "../src/x/errors.js";
import { parseLimit, parsePostId, parseUsername } from "../src/x/parse.js";
import { safeEqual } from "../src/x/secret.js";
import type { TokenSet } from "../src/x/types.js";

export type TokenKv = {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
};

export type Env = {
  API_TOKEN?: string;
  X_ACCESS_TOKEN?: string;
  X_REFRESH_TOKEN?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  X_BEARER_TOKEN?: string;
  TOKENS?: TokenKv;
};

export type TokenCache = {
  tokens?: TokenSet;
};

export type Deps = {
  fetch?: typeof fetch;
  now?: () => number;
  cache?: TokenCache;
};

const moduleCache: TokenCache = {};
const TOKEN_KEY = "user";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};

export async function handleRequest(
  request: Request,
  env: Env,
  deps: Deps = {},
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    if (request.method !== "GET" && request.method !== "HEAD")
      return methodNotAllowed(["GET", "HEAD"]);
    return json({ ok: true });
  }

  const denied = authorize(request, env);
  if (denied) return denied;

  try {
    return await dispatch(request, url, env, deps);
  } catch (error) {
    return errorResponse(error);
  }
}

async function dispatch(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const postMatch = url.pathname.match(/^\/v1\/tweets\/([0-9]{1,19})$/);
  if (postMatch) {
    const id = postMatch[1];
    if (!id) return json({ error: "Not found" }, 404);
    if (request.method === "GET") return json(await (await clientFor(env, deps)).getPost(id));
    if (request.method === "DELETE") {
      await (await clientFor(env, deps)).deletePost(id);
      return json({ deleted: true, id });
    }
    return methodNotAllowed(["GET", "DELETE"]);
  }

  if (url.pathname === "/v1/tweets" && request.method === "POST") {
    const body = await readPostBody(request);
    const post = await (await clientFor(env, deps)).createPost(body.text, body.replyTo);
    return json(post, 201);
  }
  if (url.pathname === "/v1/tweets") return methodNotAllowed(["POST"]);

  if (url.pathname === "/v1/me") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    return json(await (await clientFor(env, deps)).me());
  }

  if (url.pathname === "/v1/timeline") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const client = await clientFor(env, deps);
    const limit = parseLimit(url.searchParams.get("limit") ?? undefined);
    const username = url.searchParams.get("username");
    const user = username
      ? await client.getUserByUsername(parseUsername(username))
      : await client.me();
    return json(await client.listUserPosts(user.id, limit));
  }

  if (url.pathname === "/v1/home") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const client = await clientFor(env, deps);
    const limit = parseLimit(url.searchParams.get("limit") ?? undefined);
    const me = await client.me();
    return json(await client.listHome(me.id, limit));
  }

  if (url.pathname === "/v1/search") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    const query = url.searchParams.get("q");
    if (!query) throw new UsageError("Query parameter q is required");
    const limit = parseLimit(url.searchParams.get("limit") ?? undefined);
    return json(await (await clientFor(env, deps)).searchRecent(query, limit));
  }

  return json({ error: "Not found" }, 404);
}

function authorize(request: Request, env: Env): Response | null {
  if (!env.API_TOKEN) return json({ error: "Worker API token is not configured" }, 500);
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const presented = match?.[1] ?? "";
  if (!match || !safeEqual(presented, env.API_TOKEN)) return json({ error: "Unauthorized" }, 401);
  return null;
}

async function clientFor(env: Env, deps: Deps): Promise<XClient> {
  const cache = deps.cache ?? moduleCache;
  if (!cache.tokens && env.TOKENS) {
    const stored = await env.TOKENS.get(TOKEN_KEY, "json");
    if (isTokenSet(stored)) cache.tokens = stored;
  }
  const stored = cache.tokens;
  const accessToken = stored?.accessToken ?? env.X_ACCESS_TOKEN;
  const refreshToken = stored ? stored.refreshToken : env.X_REFRESH_TOKEN;
  const bearerToken = env.X_BEARER_TOKEN;
  if (!accessToken && !bearerToken) throw new AuthError("Worker is missing X credentials");

  return new XClient({
    accessToken,
    refreshToken,
    expiresAt: stored?.expiresAt,
    clientId: env.X_CLIENT_ID,
    clientSecret: env.X_CLIENT_SECRET,
    bearerToken,
    fetch: deps.fetch,
    now: deps.now,
    onToken: async (tokens) => {
      cache.tokens = tokens;
      if (env.TOKENS) await env.TOKENS.put(TOKEN_KEY, JSON.stringify(tokens));
    },
  });
}

async function readPostBody(request: Request): Promise<{ text: string; replyTo?: string }> {
  const raw = await request.text();
  if (raw.length > 100_000) throw new UsageError("Request body is too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError("Request body must be JSON");
  }
  if (!parsed || typeof parsed !== "object")
    throw new UsageError("Request body must be a JSON object");
  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== "string" || record.text.trim().length === 0) {
    throw new UsageError("Field text is required");
  }
  if (record.text.length > 25_000)
    throw new UsageError("Post text is longer than 25,000 characters");
  const body: { text: string; replyTo?: string } = { text: record.text.trim() };
  if (record.replyTo !== undefined) {
    if (typeof record.replyTo !== "string") throw new UsageError("Field replyTo must be a post id");
    body.replyTo = parsePostId(record.replyTo);
  }
  return body;
}

function isTokenSet(value: unknown): value is TokenSet {
  return Boolean(
    value &&
      typeof value === "object" &&
      "accessToken" in value &&
      typeof value.accessToken === "string" &&
      value.accessToken.length > 0,
  );
}

function errorResponse(error: unknown): Response {
  if (error instanceof UsageError) return json({ error: error.message }, 400);
  if (error instanceof AuthError) return json({ error: error.message }, 401);
  if (error instanceof XApiError) return json({ error: error.message }, error.status || 502);
  const message = error instanceof Error ? error.message : "Unexpected error";
  return json({ error: message }, 500);
}

function methodNotAllowed(allow: string[]): Response {
  return json({ error: "Method not allowed" }, 405, { allow: allow.join(", ") });
}

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}
