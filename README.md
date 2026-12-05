# tweet-reader

`xread` is a command line tool for reading and posting on X through the official [X API v2](https://docs.x.com/x-api/introduction). A Cloudflare Worker exposes the same operations over HTTP.

The CLI signs in with [OAuth 2.0 Authorization Code and PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code). OAuth 1.0a is disabled for new X apps and is scheduled for retirement on January 31, 2027. Requests go to `https://api.x.com`. X bills self-serve API use per request.

## Commands

```bash
xread auth login
xread auth status
xread auth logout
xread whoami
xread read 20
xread read https://x.com/XDevelopers/status/20
xread timeline
xread timeline XDevelopers --limit 5
xread home --limit 20
xread search "from:XDevelopers -is:retweet" --limit 10
xread post "Hello from xread"
echo "Hello from stdin" | xread post
xread post "Nice thread" --reply-to 20
xread delete 20 --yes
```

Add `--json` for a stable JSON document. Exit codes are `0` success, `1` usage error, `2` authentication required, and `3` an X API error.

## Configure an X app

1. Create a project and an app in the [X developer console](https://developer.x.com).
2. Enable OAuth 2.0. A native app is a public client and does not need a client secret. A web or automated app does.
3. Register this callback URL, exactly:

   `http://127.0.0.1:53682/callback`

4. Enable the scopes `tweet.read`, `tweet.write`, `users.read`, and `offline.access`.

Reading public posts also works with an app-only bearer token. Posting, deleting, `whoami`, and the home timeline need a user token.

## Install

Node.js 20.10 or newer is required. Deploying the Worker needs Node.js 22, which is what `.nvmrc` selects.

```bash
npm install
npm run build
npm link
```

During development, `npm run dev -- read 20` runs the TypeScript entry directly.

## Sign in

```bash
xread auth login --client-id "$XREAD_CLIENT_ID"
```

The command opens the X consent screen and listens on the loopback callback. Tokens are written to `~/.config/xread/credentials.json` with mode `0600`. The directory is mode `0700`. On Windows the directory is `%APPDATA%\xread`.

`XREAD_CONFIG_DIR` or `--config-dir` overrides that location. These environment variables override the files when they are set:

| Variable | Purpose |
| --- | --- |
| `XREAD_CLIENT_ID` | OAuth client id |
| `XREAD_CLIENT_SECRET` | Client secret for a confidential app |
| `XREAD_REDIRECT_URI` | Loopback callback registered on the app |
| `XREAD_ACCESS_TOKEN` | User access token |
| `XREAD_REFRESH_TOKEN` | Refresh token (`offline.access`) |
| `XREAD_BEARER_TOKEN` | App-only bearer token for public reads |

Unprefixed `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_ACCESS_TOKEN`, `X_REFRESH_TOKEN`, and `X_BEARER_TOKEN` are accepted when the `XREAD_` name is unset. Access tokens last about two hours. A refresh token is rotated and saved when `offline.access` was granted.

`xread auth status` reports what is stored and does not print secrets.

## Worker

The Worker is an HTTP adapter in front of the same client. It refuses every route except `GET /health` until `API_TOKEN` is set, and it compares that token without short-circuiting on the first differing character.

| Method | Path | Body or query |
| --- | --- | --- |
| `GET` | `/health` | none |
| `GET` | `/v1/me` | none |
| `GET` | `/v1/tweets/:id` | none |
| `DELETE` | `/v1/tweets/:id` | none |
| `POST` | `/v1/tweets` | `{ "text": "...", "replyTo": "optional id" }` |
| `GET` | `/v1/timeline` | `username`, `limit` |
| `GET` | `/v1/home` | `limit` |
| `GET` | `/v1/search` | `q`, `limit` |

Send `Authorization: Bearer <API_TOKEN>` on every route except `/health`.

```bash
npx wrangler secret put API_TOKEN
npx wrangler secret put X_ACCESS_TOKEN
npx wrangler secret put X_REFRESH_TOKEN
npx wrangler secret put X_CLIENT_ID
# Optional for public reads without a user token:
npx wrangler secret put X_BEARER_TOKEN
npx wrangler deploy
```

Copy `.dev.vars.example` to `.dev.vars` for `wrangler dev`. Refresh tokens rotate. To keep the rotated token across Worker isolates, create a KV namespace and uncomment the binding in `wrangler.jsonc`:

```bash
npx wrangler kv namespace create TOKENS
```

Without KV, a refresh lives for the life of that isolate. Omit `X_REFRESH_TOKEN` if you would rather replace `X_ACCESS_TOKEN` yourself when it expires.

```bash
curl https://tweet-reader.<account>.workers.dev/health
curl -H "Authorization: Bearer $API_TOKEN" \
  https://tweet-reader.<account>.workers.dev/v1/tweets/20
```

## GitHub and Cloudflare

Continuous integration runs lint, typecheck, tests, and a production build on every push and pull request.

The deploy workflow publishes the Worker when a push to `main` has both repository secrets:

- `CLOUDFLARE_API_TOKEN`, created from the **Edit Cloudflare Workers** template
- `CLOUDFLARE_ACCOUNT_ID`

The workflow skips the deploy step when those secrets are absent.

## Development

```bash
npm run check
npm test
npm run build
```

`src/x` is the API client, OAuth, and parsers. It does not touch the filesystem, so the CLI and the Worker both use it. `src/config` is the credential store. `worker/index.ts` is the HTTP adapter.

Tests mock `fetch`. They do not call X or Cloudflare.
