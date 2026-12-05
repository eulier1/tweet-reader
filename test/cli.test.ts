import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeCredentials } from "../src/config/store.js";
import { run } from "../src/program.js";
import { VERSION } from "../src/version.js";
import { jsonResponse, mockFetch, samplePost, testIo } from "./support.js";

const directories: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "xread-cli-"));
  directories.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("CLI", () => {
  it("prints help and the package version", async () => {
    const io = testIo();
    expect(await run(["node", "xread", "--help"], io)).toBe(0);
    expect(io.out).toContain("Read one post");
    expect(io.out).toContain("Publish a post");
    const version = testIo();
    expect(await run(["node", "xread", "--version"], version)).toBe(0);
    expect(version.out.trim()).toBe(VERSION);
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(pkg.version).toBe(VERSION);
  });

  it("reads a post from saved credentials", async () => {
    const dir = await tempDir();
    await writeCredentials(dir, { accessToken: "user-token" });
    const http = mockFetch(() => jsonResponse(samplePost));
    const io = testIo({ fetch: http.fetch });
    const code = await run(
      ["node", "xread", "--config-dir", dir, "read", "https://x.com/ada/status/100"],
      io,
    );
    expect(code).toBe(0);
    expect(io.out).toContain("@ada");
    expect(io.out).toContain("hello from x");
    expect(http.calls[0]?.url).toContain("/2/tweets/100");
  });

  it("prints JSON and posts text from stdin", async () => {
    const dir = await tempDir();
    await writeCredentials(dir, { accessToken: "user-token" });
    const http = mockFetch(() => jsonResponse({ data: { id: "77", text: "piped" } }, 201));
    const io = testIo({
      fetch: http.fetch,
      isTTY: false,
      readStdin: async () => "piped\n",
    });
    const code = await run(["node", "xread", "--config-dir", dir, "--json", "post"], io);
    expect(code).toBe(0);
    expect(JSON.parse(io.out)).toMatchObject({ id: "77", text: "piped" });
  });

  it("requires confirmation before deleting", async () => {
    const dir = await tempDir();
    await writeCredentials(dir, { accessToken: "user-token" });
    const http = mockFetch(() => jsonResponse({ data: { deleted: true } }));
    const io = testIo({ fetch: http.fetch });
    expect(await run(["node", "xread", "--config-dir", dir, "delete", "100"], io)).toBe(1);
    expect(http.calls).toHaveLength(0);
    expect(io.err).toContain("--yes");

    const confirmed = testIo({ fetch: http.fetch });
    expect(
      await run(["node", "xread", "--config-dir", dir, "delete", "100", "--yes"], confirmed),
    ).toBe(0);
    expect(confirmed.out).toContain("Deleted 100");
  });

  it("returns exit code 2 when posting without credentials", async () => {
    const dir = await tempDir();
    const io = testIo();
    const code = await run(["node", "xread", "--config-dir", dir, "post", "hello"], io);
    expect(code).toBe(2);
    expect(io.err).toContain("xread auth login");
  });

  it("searches with a bearer token", async () => {
    const dir = await tempDir();
    const http = mockFetch(() =>
      jsonResponse({ data: [samplePost.data], includes: samplePost.includes }),
    );
    const io = testIo({
      fetch: http.fetch,
      env: { XREAD_BEARER_TOKEN: "app-token" },
    });
    const code = await run(
      ["node", "xread", "--config-dir", dir, "search", "from:ada", "hello", "--limit", "5"],
      io,
    );
    expect(code).toBe(0);
    expect(io.out).toContain("@ada");
    expect(http.calls[0]?.url).toContain("query=from%3Aada+hello");
    expect(http.calls[0]?.headers.get("authorization")).toBe("Bearer app-token");
  });

  it("shows auth status without printing secrets", async () => {
    const dir = await tempDir();
    await writeCredentials(dir, { accessToken: "super-secret", scope: "tweet.read" });
    const io = testIo();
    expect(await run(["node", "xread", "--config-dir", dir, "auth", "status"], io)).toBe(0);
    expect(io.out).toContain("user token: present");
    expect(io.out).toContain("tweet.read");
    expect(io.out).not.toContain("super-secret");
  });
});
