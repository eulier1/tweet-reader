import { Command, CommanderError } from "commander";
import { openUrl } from "./auth/browser.js";
import { login } from "./auth/login.js";
import { defaultConfigDir } from "./config/paths.js";
import { readConfig, removeCredentials, writeConfig, writeCredentials } from "./config/store.js";
import { formatPost, formatUser } from "./format.js";
import { first, loadSession, openClient } from "./session.js";
import { VERSION } from "./version.js";
import type { XClient } from "./x/client.js";
import { AuthError, UsageError, XApiError } from "./x/errors.js";
import { DEFAULT_SCOPES } from "./x/oauth.js";
import { parseLimit, parsePostId, parseScopes, parseUsername } from "./x/parse.js";
import type { PostView, UserView } from "./x/types.js";

const MAX_POST_LENGTH = 25_000;

export type Io = {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  env: NodeJS.ProcessEnv;
  isTTY: boolean;
  readStdin: () => Promise<string>;
  openUrl: (url: string) => Promise<void>;
  fetch?: typeof fetch;
  now?: () => number;
};

type Globals = {
  json?: boolean;
  configDir?: string;
};

export async function run(argv: string[], io: Io = defaultIo()): Promise<number> {
  const program = buildProgram(io);
  try {
    await program.parseAsync(argv);
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    return report(error, io);
  }
}

function buildProgram(io: Io): Command {
  const program = new Command();
  program
    .name("xread")
    .description("Read and post on X")
    .version(VERSION)
    .option("--json", "print JSON")
    .option("--config-dir <dir>", "directory for config and tokens")
    .showHelpAfterError()
    .exitOverride()
    .configureOutput({
      writeOut: (text) => io.stdout(text),
      writeErr: (text) => io.stderr(text),
    });

  const auth = program.command("auth").description("Manage credentials");
  auth
    .command("login")
    .description("Sign in with OAuth 2.0 PKCE")
    .option("--client-id <id>", "OAuth 2.0 client id")
    .option("--client-secret <secret>", "client secret for a confidential app")
    .option("--redirect-uri <uri>", "loopback redirect URI registered on the app")
    .option("--scopes <list>", "space or comma separated scopes")
    .action(async function (this: Command) {
      await runLogin(this, io);
    });
  auth
    .command("status")
    .description("Show whether credentials are stored, without printing them")
    .action(async function (this: Command) {
      await runStatus(this, io);
    });
  auth
    .command("logout")
    .description("Delete saved user tokens")
    .action(async function (this: Command) {
      await removeCredentials(directory(this, io));
      emit(this, io, { ok: true }, "Logged out.\n");
    });

  program
    .command("whoami")
    .description("Show the authenticated account")
    .action(async function (this: Command) {
      const user = await (await userClient(this, io)).me();
      emit(this, io, user, `${formatUser(user)}\n`);
    });

  program
    .command("read")
    .description("Read one post")
    .argument("<id>", "post id or status URL")
    .action(async function (this: Command, id: string) {
      const post = await (await anyClient(this, io)).getPost(parsePostId(id));
      emit(this, io, post, `${formatPost(post, io.now?.())}\n`);
    });

  program
    .command("timeline")
    .description("List posts from you or from another account")
    .argument("[username]", "account to read; defaults to you")
    .option("-n, --limit <count>", "number of posts, from 1 to 100", "10")
    .action(async function (this: Command, username: string | undefined) {
      const limit = parseLimit(this.opts<{ limit?: string }>().limit);
      const client = username ? await anyClient(this, io) : await userClient(this, io);
      const user = username
        ? await client.getUserByUsername(parseUsername(username))
        : await client.me();
      const posts = await client.listUserPosts(user.id, limit);
      emitPosts(this, io, posts);
    });

  program
    .command("home")
    .description("Reverse-chronological home timeline")
    .option("-n, --limit <count>", "number of posts, from 1 to 100", "10")
    .action(async function (this: Command) {
      const limit = parseLimit(this.opts<{ limit?: string }>().limit);
      const client = await userClient(this, io);
      const me = await client.me();
      emitPosts(this, io, await client.listHome(me.id, limit));
    });

  program
    .command("search")
    .description("Search public posts from the last 7 days")
    .argument("<query...>", "search query")
    .option("-n, --limit <count>", "number of posts, from 1 to 100", "10")
    .action(async function (this: Command, words: string[]) {
      const limit = parseLimit(this.opts<{ limit?: string }>().limit);
      const posts = await (await anyClient(this, io)).searchRecent(words.join(" "), limit);
      emitPosts(this, io, posts);
    });

  program
    .command("post")
    .description("Publish a post")
    .argument("[text...]", "post text; read from stdin when omitted")
    .option("--reply-to <id>", "post id or URL to reply to")
    .action(async function (this: Command, words: string[]) {
      const text = await readPostText(words, io);
      const replyTo = optionalPostId(this.opts<{ replyTo?: string }>().replyTo);
      const post = await (await userClient(this, io)).createPost(text, replyTo);
      emit(this, io, post, `${formatPost(post, io.now?.())}\n`);
    });

  program
    .command("delete")
    .description("Delete one of your posts")
    .argument("<id>", "post id or status URL")
    .option("--yes", "confirm deletion")
    .action(async function (this: Command, idArg: string) {
      const id = parsePostId(idArg);
      if (!this.opts<{ yes?: boolean }>().yes) {
        throw new UsageError(`This deletes post ${id}. Re-run with --yes to confirm.`);
      }
      await (await userClient(this, io)).deletePost(id);
      emit(this, io, { deleted: true, id }, `Deleted ${id}\n`);
    });

  return program;
}

async function runLogin(command: Command, io: Io): Promise<void> {
  const dir = directory(command, io);
  const existing = (await readConfig(dir)) ?? {};
  const flags = command.opts<{
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    scopes?: string;
  }>();
  const clientId =
    flags.clientId ?? first(io.env, ["XREAD_CLIENT_ID", "X_CLIENT_ID"]) ?? existing.clientId;
  if (!clientId) {
    throw new UsageError(
      "Pass --client-id or set XREAD_CLIENT_ID. Create an app at https://developer.x.com.",
    );
  }
  const clientSecret =
    flags.clientSecret ??
    first(io.env, ["XREAD_CLIENT_SECRET", "X_CLIENT_SECRET"]) ??
    existing.clientSecret;
  const redirectUri =
    flags.redirectUri ??
    first(io.env, ["XREAD_REDIRECT_URI"]) ??
    existing.redirectUri ??
    (await loadSession(dir, io.env)).redirectUri;
  const scopes = flags.scopes ? parseScopes(flags.scopes) : [...DEFAULT_SCOPES];
  if (scopes.length === 0) throw new UsageError("Provide at least one scope.");

  const tokens = await login({
    clientId,
    clientSecret,
    redirectUri,
    scopes,
    fetch: io.fetch,
    onUrl: (url) => {
      io.stderr(`Authorize this app:\n${url}\n`);
      void io.openUrl(url).catch(() => {
        io.stderr("Could not open a browser. Open the URL above.\n");
      });
    },
  });
  await writeConfig(dir, {
    clientId,
    clientSecret,
    redirectUri,
    bearerToken: existing.bearerToken,
  });
  await writeCredentials(dir, tokens);
  emit(command, io, { ok: true, scope: tokens.scope ?? null }, "Logged in. Tokens saved.\n");
}

async function runStatus(command: Command, io: Io): Promise<void> {
  const session = await loadSession(directory(command, io), io.env);
  const payload = {
    clientId: Boolean(session.clientId),
    userToken: Boolean(session.accessToken),
    refreshToken: Boolean(session.refreshToken),
    bearerToken: Boolean(session.bearerToken),
    expiresAt: session.expiresAt ?? null,
    scope: session.scope ?? null,
    redirectUri: session.redirectUri,
    tokenSource: session.tokenSource,
  };
  const lines = [
    `client id: ${payload.clientId ? "set" : "missing"}`,
    `user token: ${describeToken(session.accessToken, session.expiresAt, io.now?.() ?? Date.now())}`,
    `refresh token: ${payload.refreshToken ? "present" : "absent"}`,
    `app bearer: ${payload.bearerToken ? "present" : "absent"}`,
    `redirect URI: ${payload.redirectUri}`,
  ];
  if (payload.scope) lines.push(`scopes: ${payload.scope}`);
  emit(command, io, payload, `${lines.join("\n")}\n`);
}

async function readPostText(words: string[], io: Io): Promise<string> {
  let text = words.join(" ").trim();
  if (!text) {
    if (io.isTTY) throw new UsageError("Pass the post text, or pipe it on stdin.");
    text = (await io.readStdin()).trim();
  }
  if (!text) throw new UsageError("Post text is empty.");
  if (text.length > MAX_POST_LENGTH) {
    throw new UsageError("Post text is longer than 25,000 characters.");
  }
  return text;
}

function optionalPostId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return parsePostId(value);
}

async function userClient(command: Command, io: Io): Promise<XClient> {
  const client = await buildClient(command, io);
  if (!client.hasUserToken()) {
    throw new AuthError("A user access token is required. Run `xread auth login`.");
  }
  return client;
}

async function anyClient(command: Command, io: Io): Promise<XClient> {
  const client = await buildClient(command, io);
  if (!client.hasAnyToken()) {
    throw new AuthError("Set XREAD_BEARER_TOKEN or run `xread auth login`.");
  }
  return client;
}

async function buildClient(command: Command, io: Io): Promise<XClient> {
  const session = await loadSession(directory(command, io), io.env);
  return openClient(session, { fetch: io.fetch, now: io.now });
}

function directory(command: Command, io: Io): string {
  return globals(command).configDir ?? defaultConfigDir(io.env);
}

function globals(command: Command): Globals {
  return command.optsWithGlobals() as Globals;
}

function emit(command: Command, io: Io, value: unknown, text: string): void {
  io.stdout(globals(command).json ? `${JSON.stringify(value, null, 2)}\n` : text);
}

function emitPosts(command: Command, io: Io, posts: PostView[]): void {
  if (globals(command).json) {
    io.stdout(`${JSON.stringify(posts, null, 2)}\n`);
    return;
  }
  io.stdout(
    posts.length === 0
      ? "No posts.\n"
      : `${posts.map((post) => formatPost(post, io.now?.())).join("\n\n")}\n`,
  );
}

function describeToken(
  token: string | undefined,
  expiresAt: number | undefined,
  now: number,
): string {
  if (!token) return "absent";
  if (expiresAt === undefined) return "present";
  const when = new Date(expiresAt).toISOString();
  return expiresAt <= now ? `present, expired ${when}` : `present, expires ${when}`;
}

function report(error: unknown, io: Io): number {
  if (error instanceof UsageError || error instanceof AuthError || error instanceof XApiError) {
    io.stderr(`error: ${error.message}\n`);
    return error.exitCode;
  }
  const message = error instanceof Error ? error.message : "Unexpected error";
  io.stderr(`error: ${message}\n`);
  return 1;
}

function defaultIo(): Io {
  return {
    stdout: (chunk) => {
      process.stdout.write(chunk);
    },
    stderr: (chunk) => {
      process.stderr.write(chunk);
    },
    env: process.env,
    isTTY: Boolean(process.stdin.isTTY),
    readStdin: readStdin,
    openUrl,
    fetch: globalThis.fetch,
    now: () => Date.now(),
  };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export type { PostView, UserView };
