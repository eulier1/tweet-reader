import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readConfig, readCredentials, writeConfig, writeCredentials } from "../src/config/store.js";
import { loadSession } from "../src/session.js";

const directories: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "xread-"));
  directories.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("credential store", () => {
  it("writes config and tokens with private permissions", async () => {
    const dir = await tempDir();
    await writeConfig(dir, { clientId: "client", redirectUri: "http://127.0.0.1:8976/callback" });
    await writeCredentials(dir, { accessToken: "access", refreshToken: "refresh", expiresAt: 50 });

    expect(await readConfig(dir)).toMatchObject({ clientId: "client" });
    expect(await readCredentials(dir)).toMatchObject({ accessToken: "access", expiresAt: 50 });
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, "credentials.json"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "config.json"))).mode & 0o777).toBe(0o600);
  });

  it("lets environment tokens override the file", async () => {
    const dir = await tempDir();
    await writeCredentials(dir, { accessToken: "from-file", refreshToken: "file-refresh" });
    const session = await loadSession(dir, {
      XREAD_ACCESS_TOKEN: "from-env",
      X_REFRESH_TOKEN: "env-refresh",
      XREAD_BEARER_TOKEN: "bearer",
    });
    expect(session.accessToken).toBe("from-env");
    expect(session.refreshToken).toBe("env-refresh");
    expect(session.bearerToken).toBe("bearer");
    expect(session.tokenSource).toBe("env");
  });
});
