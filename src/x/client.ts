import { VERSION } from "../version.js";
import { type ApiProblem, AuthError, XApiError } from "./errors.js";
import { readJson } from "./json.js";
import { refreshAccessToken } from "./oauth.js";
import type { AuthorView, PostView, TokenSet, UserView } from "./types.js";

const POST_QUERY = {
  "tweet.fields": "created_at,public_metrics,author_id",
  expansions: "author_id",
  "user.fields": "id,name,username",
} as const;

const USER_QUERY = {
  "user.fields": "description,public_metrics",
} as const;

/** X rejects pages smaller than these sizes, so callers slice after the request. */
const MIN_PAGE = {
  userPosts: 5,
  search: 10,
  home: 1,
} as const;

type RawMetrics = {
  like_count?: number;
  retweet_count?: number;
  reply_count?: number;
  quote_count?: number;
};

type RawPost = {
  id: string;
  text: string;
  created_at?: string;
  author_id?: string;
  public_metrics?: RawMetrics;
};

type RawUser = {
  id: string;
  name: string;
  username: string;
  description?: string;
  public_metrics?: {
    followers_count?: number;
    following_count?: number;
    tweet_count?: number;
  };
};

type RawIncludes = {
  users?: RawUser[];
};

type PostList = {
  data?: RawPost[];
  includes?: RawIncludes;
};

export type ClientOptions = {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  bearerToken?: string;
  scope?: string;
  fetch?: typeof fetch;
  now?: () => number;
  onToken?: (tokens: TokenSet) => Promise<void> | void;
  baseUrl?: string;
};

type AuthMode = "user" | "any";

export class XClient {
  private accessToken: string | undefined;
  private refreshToken: string | undefined;
  private expiresAt: number | undefined;
  private scope: string | undefined;
  private readonly clientId: string | undefined;
  private readonly clientSecret: string | undefined;
  private readonly bearerToken: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onToken: ((tokens: TokenSet) => Promise<void> | void) | undefined;
  private readonly baseUrl: string;
  private refreshInFlight: Promise<void> | null = null;

  constructor(options: ClientOptions) {
    this.accessToken = options.accessToken;
    this.refreshToken = options.refreshToken;
    this.expiresAt = options.expiresAt;
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.bearerToken = options.bearerToken;
    this.scope = options.scope;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.onToken = options.onToken;
    this.baseUrl = (options.baseUrl ?? "https://api.x.com").replace(/\/$/, "");
  }

  hasUserToken(): boolean {
    return Boolean(this.accessToken);
  }

  hasAnyToken(): boolean {
    return Boolean(this.accessToken || this.bearerToken);
  }

  async getPost(id: string): Promise<PostView> {
    const payload = await this.send<{ data?: RawPost; includes?: RawIncludes }>(
      "GET",
      `/2/tweets/${id}`,
      { auth: "any", query: { ...POST_QUERY } },
    );
    if (!payload?.data) throw new XApiError(`No post with id ${id}`, 404);
    return toPostView(payload.data, payload.includes);
  }

  async listUserPosts(userId: string, limit: number): Promise<PostView[]> {
    return this.listPosts(
      `/2/users/${userId}/tweets`,
      { ...POST_QUERY, max_results: String(pageSize(limit, MIN_PAGE.userPosts)) },
      limit,
      "any",
    );
  }

  async listHome(userId: string, limit: number): Promise<PostView[]> {
    return this.listPosts(
      `/2/users/${userId}/timelines/reverse_chronological`,
      { ...POST_QUERY, max_results: String(pageSize(limit, MIN_PAGE.home)) },
      limit,
      "user",
    );
  }

  async searchRecent(query: string, limit: number): Promise<PostView[]> {
    return this.listPosts(
      "/2/tweets/search/recent",
      {
        ...POST_QUERY,
        query,
        max_results: String(pageSize(limit, MIN_PAGE.search)),
      },
      limit,
      "any",
    );
  }

  async createPost(text: string, replyTo?: string): Promise<PostView> {
    const body: Record<string, unknown> = { text };
    if (replyTo) body.reply = { in_reply_to_tweet_id: replyTo };
    const payload = await this.send<{ data?: RawPost }>("POST", "/2/tweets", {
      auth: "user",
      json: body,
    });
    if (!payload?.data) throw new XApiError("X did not return the created post", 502);
    return toPostView(payload.data);
  }

  async deletePost(id: string): Promise<void> {
    const payload = await this.send<{ data?: { deleted?: boolean } }>("DELETE", `/2/tweets/${id}`, {
      auth: "user",
    });
    if (!payload?.data?.deleted) throw new XApiError("X did not confirm deletion", 502);
  }

  async me(): Promise<UserView> {
    const payload = await this.send<{ data?: RawUser }>("GET", "/2/users/me", {
      auth: "user",
      query: { ...USER_QUERY },
    });
    if (!payload?.data) throw new XApiError("X did not return the authenticated user", 502);
    return toUserView(payload.data);
  }

  async getUserByUsername(username: string): Promise<UserView> {
    const payload = await this.send<{ data?: RawUser }>(
      "GET",
      `/2/users/by/username/${encodeURIComponent(username)}`,
      { auth: "any", query: { ...USER_QUERY } },
    );
    if (!payload?.data) throw new XApiError(`No user named @${username}`, 404);
    return toUserView(payload.data);
  }

  private async listPosts(
    path: string,
    query: Record<string, string | undefined>,
    limit: number,
    auth: AuthMode,
  ): Promise<PostView[]> {
    const payload = await this.send<PostList>("GET", path, { auth, query });
    const posts = payload?.data ?? [];
    return posts.slice(0, limit).map((post) => toPostView(post, payload?.includes));
  }

  private async send<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options: {
      auth: AuthMode;
      query?: Record<string, string | undefined>;
      json?: unknown;
      retried?: boolean;
    },
  ): Promise<T | null> {
    const usedUserToken = options.auth === "user" || Boolean(this.accessToken);
    const headers = new Headers({
      accept: "application/json",
      authorization: await this.authorizationHeader(options.auth),
      "user-agent": `tweet-reader/${VERSION}`,
    });
    let body: string | undefined;
    if (options.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.json);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.url(path, options.query), { method, headers, body });
    } catch (error) {
      const message = error instanceof Error ? error.message : "request failed";
      throw new XApiError(`Network request failed: ${message}`, 0);
    }

    if (response.status === 401 && usedUserToken && !options.retried && this.canRefresh()) {
      await this.refresh();
      return this.send(method, path, { ...options, retried: true });
    }

    const payload = await readJson(response);
    if (!response.ok) throw toApiError(response, payload);
    return payload as T | null;
  }

  private async authorizationHeader(mode: AuthMode): Promise<string> {
    if (mode === "user" || this.accessToken) {
      return `Bearer ${await this.ensureUserToken()}`;
    }
    if (this.bearerToken) return `Bearer ${this.bearerToken}`;
    throw new AuthError("Set XREAD_BEARER_TOKEN or run `xread auth login`.");
  }

  private async ensureUserToken(): Promise<string> {
    if (!this.accessToken) {
      throw new AuthError("A user access token is required. Run `xread auth login`.");
    }
    if (
      this.expiresAt !== undefined &&
      this.expiresAt - 60_000 <= this.now() &&
      this.canRefresh()
    ) {
      await this.refresh();
    }
    if (!this.accessToken) throw new AuthError("Missing access token after refresh.");
    return this.accessToken;
  }

  private canRefresh(): boolean {
    return Boolean(this.refreshToken && this.clientId);
  }

  private async refresh(): Promise<void> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.performRefresh().finally(() => {
        this.refreshInFlight = null;
      });
    }
    await this.refreshInFlight;
  }

  private async performRefresh(): Promise<void> {
    if (!this.refreshToken || !this.clientId) {
      throw new AuthError("Access token expired. Run `xread auth login` again.");
    }
    const tokens = await refreshAccessToken({
      refreshToken: this.refreshToken,
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      fetchImpl: this.fetchImpl,
      now: this.now,
      baseUrl: this.baseUrl,
    });
    this.accessToken = tokens.accessToken;
    if (tokens.refreshToken) this.refreshToken = tokens.refreshToken;
    if (tokens.expiresAt !== undefined) this.expiresAt = tokens.expiresAt;
    if (tokens.scope) this.scope = tokens.scope;
    if (!this.onToken) return;
    const stored: TokenSet = { accessToken: tokens.accessToken };
    if (this.refreshToken) stored.refreshToken = this.refreshToken;
    if (this.expiresAt !== undefined) stored.expiresAt = this.expiresAt;
    if (tokens.scope ?? this.scope) stored.scope = tokens.scope ?? this.scope;
    await this.onToken(stored);
  }

  private url(path: string, query?: Record<string, string | undefined>): string {
    const url = new URL(path, `${this.baseUrl}/`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }
}

export function toPostView(post: RawPost, includes?: RawIncludes): PostView {
  const author = authorFrom(includes, post.author_id);
  return {
    id: post.id,
    text: post.text,
    createdAt: post.created_at ?? null,
    author,
    metrics: post.public_metrics
      ? {
          likes: post.public_metrics.like_count ?? 0,
          reposts: post.public_metrics.retweet_count ?? 0,
          replies: post.public_metrics.reply_count ?? 0,
          quotes: post.public_metrics.quote_count ?? 0,
        }
      : null,
    url: author
      ? `https://x.com/${author.username}/status/${post.id}`
      : `https://x.com/i/status/${post.id}`,
  };
}

function authorFrom(
  includes: RawIncludes | undefined,
  authorId: string | undefined,
): AuthorView | null {
  if (!authorId || !includes?.users) return null;
  const user = includes.users.find((candidate) => candidate.id === authorId);
  if (!user) return null;
  return { id: user.id, username: user.username, name: user.name };
}

function toUserView(user: RawUser): UserView {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    description: user.description ?? null,
    metrics: user.public_metrics
      ? {
          followers: user.public_metrics.followers_count ?? 0,
          following: user.public_metrics.following_count ?? 0,
          posts: user.public_metrics.tweet_count ?? 0,
        }
      : null,
  };
}

function pageSize(requested: number, minimum: number): number {
  return Math.min(100, Math.max(minimum, requested));
}

function toApiError(response: Response, payload: unknown): Error {
  const { message, problems } = problemMessage(payload, response.statusText);
  if (response.status === 401) return new AuthError(message || "Unauthorized");
  if (response.status === 429) {
    const reset = response.headers.get("x-rate-limit-reset");
    const when =
      reset && /^[0-9]+$/.test(reset) ? new Date(Number(reset) * 1000).toISOString() : null;
    const suffix = when ? ` Rate limit resets at ${when}.` : "";
    return new XApiError(`${message}.${suffix}`.replace("..", "."), 429, problems);
  }
  return new XApiError(message || `Request failed (${response.status})`, response.status, problems);
}

function problemMessage(
  payload: unknown,
  statusText: string,
): { message: string; problems: ApiProblem[] } {
  if (!payload || typeof payload !== "object") {
    return { message: statusText || "Request failed", problems: [] };
  }
  const record = payload as Record<string, unknown>;
  const problems: ApiProblem[] = [];
  if (Array.isArray(record.errors)) {
    for (const entry of record.errors) {
      if (entry && typeof entry === "object") problems.push(entry as ApiProblem);
    }
  }
  if (typeof record.detail === "string" || typeof record.title === "string") {
    const problem: ApiProblem = {};
    if (typeof record.title === "string") problem.title = record.title;
    if (typeof record.detail === "string") problem.detail = record.detail;
    if (typeof record.type === "string") problem.type = record.type;
    problems.push(problem);
  }
  const message =
    problems
      .map((problem) => problem.detail || problem.message || problem.title)
      .find((value) => value !== undefined) ||
    (typeof record.error_description === "string" ? record.error_description : undefined) ||
    (typeof record.error === "string" ? record.error : undefined) ||
    statusText ||
    "Request failed";
  return { message, problems };
}
