import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { UsageError } from "../x/errors.js";
import type { TokenSet } from "../x/types.js";

export type AppConfig = {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  bearerToken?: string;
};

const CONFIG_FILE = "config.json";
const CREDENTIALS_FILE = "credentials.json";

export async function readConfig(dir: string): Promise<AppConfig | null> {
  return readJsonFile(join(dir, CONFIG_FILE), parseConfig);
}

export async function readCredentials(dir: string): Promise<TokenSet | null> {
  return readJsonFile(join(dir, CREDENTIALS_FILE), parseCredentials);
}

export async function writeConfig(dir: string, config: AppConfig): Promise<void> {
  await writePrivate(join(dir, CONFIG_FILE), defined(config));
}

export async function writeCredentials(dir: string, tokens: TokenSet): Promise<void> {
  if (!tokens.accessToken) throw new UsageError("Refusing to store an empty access token");
  await writePrivate(join(dir, CREDENTIALS_FILE), defined(tokens));
}

export async function removeCredentials(dir: string): Promise<void> {
  await rm(join(dir, CREDENTIALS_FILE), { force: true });
}

async function readJsonFile<T>(
  path: string,
  parse: (value: unknown, path: string) => T,
): Promise<T | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`Could not parse ${path}`);
  }
  return parse(value, path);
}

async function writePrivate(path: string, value: Record<string, string | number>): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
  await chmod(join(path, ".."), 0o700);
  const temporary = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
  await chmod(path, 0o600);
}

function parseConfig(value: unknown, path: string): AppConfig {
  const record = asRecord(value, path);
  return {
    clientId: optionalString(record, "clientId", path),
    clientSecret: optionalString(record, "clientSecret", path),
    redirectUri: optionalString(record, "redirectUri", path),
    bearerToken: optionalString(record, "bearerToken", path),
  };
}

function parseCredentials(value: unknown, path: string): TokenSet {
  const record = asRecord(value, path);
  const accessToken = optionalString(record, "accessToken", path);
  if (!accessToken) throw new UsageError(`${path} is missing accessToken`);
  const tokens: TokenSet = { accessToken };
  const refreshToken = optionalString(record, "refreshToken", path);
  const scope = optionalString(record, "scope", path);
  const expiresAt = optionalNumber(record, "expiresAt", path);
  if (refreshToken) tokens.refreshToken = refreshToken;
  if (scope) tokens.scope = scope;
  if (expiresAt !== undefined) tokens.expiresAt = expiresAt;
  return tokens;
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UsageError(`${path} must contain a JSON object`);
  }
  return value as Record<string, unknown>;
}

function optionalString(
  record: Record<string, unknown>,
  key: string,
  path: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) {
    throw new UsageError(`${path} field ${key} must be a non-empty string`);
  }
  return value;
}

function optionalNumber(
  record: Record<string, unknown>,
  key: string,
  path: string,
): number | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new UsageError(`${path} field ${key} must be a number`);
  }
  return value;
}

function defined(input: object): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string" || typeof value === "number") out[key] = value;
  }
  return out;
}

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}
