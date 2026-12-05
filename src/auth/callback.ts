import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { AuthError, UsageError } from "../x/errors.js";

export type OAuthListener = {
  listening: Promise<void>;
  result: Promise<string>;
  close: () => void;
};

export function listenForOAuthCallback(input: {
  redirectUri: string;
  state: string;
  timeoutMs: number;
}): OAuthListener {
  const target = new URL(input.redirectUri);
  assertLoopback(target);
  const port = target.port === "" ? 80 : Number(target.port);
  const callbackPath = target.pathname || "/";

  let resolveListening: () => void = () => undefined;
  let rejectListening: (error: Error) => void = () => undefined;
  const listening = new Promise<void>((resolve, reject) => {
    resolveListening = resolve;
    rejectListening = reject;
  });

  let resolveResult: (code: string) => void = () => undefined;
  let rejectResult: (error: Error) => void = () => undefined;
  const result = new Promise<string>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  // If the listener fails before the caller awaits `result`, keep the rejection handled.
  void result.catch(() => undefined);

  let settled = false;
  let listeningSettled = false;
  const server = createServer((request, response) => {
    handle(request, response);
  });

  const timer = setTimeout(() => {
    finish(new AuthError("Timed out waiting for authorization. Run `xread auth login` again."));
  }, input.timeoutMs);

  const finish = (value: string | Error) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    if (typeof value === "string") resolveResult(value);
    else rejectResult(value);
  };

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", input.redirectUri);
    if (url.pathname === "/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    if (url.pathname !== callbackPath) {
      sendPage(response, 404, "Not found", "This page is only the X login callback.");
      return;
    }
    if (settled) {
      sendPage(response, 200, "Already signed in", "You can close this window.");
      return;
    }
    const error = url.searchParams.get("error");
    if (error) {
      const description = url.searchParams.get("error_description") ?? error;
      sendPage(
        response,
        400,
        "Authorization declined",
        "You can close this window and return to the terminal.",
      );
      finish(new AuthError(`Authorization declined: ${description}`));
      return;
    }
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (state !== input.state || !code) {
      sendPage(
        response,
        400,
        "Authorization failed",
        "The login response was invalid. Return to the terminal and try again.",
      );
      finish(new AuthError("Authorization response failed the state check."));
      return;
    }
    sendPage(response, 200, "Signed in", "You can close this window and return to the terminal.");
    finish(code);
  };

  server.on("listening", () => {
    listeningSettled = true;
    resolveListening();
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    const wrapped =
      error.code === "EADDRINUSE"
        ? new UsageError(`Port ${port} is already in use. Choose another redirect URI.`)
        : error;
    if (!listeningSettled) {
      listeningSettled = true;
      rejectListening(wrapped);
    }
    finish(wrapped);
  });
  server.listen(port, "127.0.0.1");

  return {
    listening,
    result,
    close: () => finish(new AuthError("Login cancelled.")),
  };
}

function assertLoopback(target: URL): void {
  if (target.protocol !== "http:") {
    throw new UsageError("Redirect URI must be http on localhost");
  }
  if (target.hostname !== "127.0.0.1" && target.hostname !== "localhost") {
    throw new UsageError("Redirect URI host must be 127.0.0.1 or localhost");
  }
  const port = target.port === "" ? 80 : Number(target.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UsageError("Redirect URI has an invalid port");
  }
}

function sendPage(response: ServerResponse, status: number, title: string, body: string): void {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    connection: "close",
  });
  response.end(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`,
  );
}
