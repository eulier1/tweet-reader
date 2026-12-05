import { createServer } from "node:net";
import type { Io } from "../src/program.js";

export class Capture {
  out = "";
  err = "";

  stdout = (chunk: string): void => {
    this.out += chunk;
  };

  stderr = (chunk: string): void => {
    this.err += chunk;
  };
}

export function testIo(overrides: Partial<Io> = {}): Io & Capture {
  const capture = new Capture();
  return {
    stdout: capture.stdout,
    stderr: capture.stderr,
    env: {},
    isTTY: true,
    readStdin: async () => "",
    openUrl: async () => undefined,
    now: () => Date.parse("2026-12-05T12:00:00.000Z"),
    ...overrides,
    get out() {
      return capture.out;
    },
    get err() {
      return capture.err;
    },
  };
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export type RecordedRequest = {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
};

export function mockFetch(handler: (request: RecordedRequest) => Promise<Response> | Response): {
  fetch: typeof fetch;
  calls: RecordedRequest[];
} {
  const calls: RecordedRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const request: RecordedRequest = {
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(request);
    return handler(request);
  };
  return { fetch: fetchImpl, calls };
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

export const samplePost = {
  data: {
    id: "100",
    text: "hello from x",
    author_id: "9",
    created_at: "2026-12-05T11:00:00.000Z",
    public_metrics: { like_count: 1, retweet_count: 2, reply_count: 3, quote_count: 4 },
  },
  includes: {
    users: [{ id: "9", name: "Ada Lovelace", username: "ada" }],
  },
};
