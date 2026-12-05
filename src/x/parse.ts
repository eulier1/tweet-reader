import { UsageError } from "./errors.js";

const POST_ID = /^[0-9]{1,19}$/;
const USERNAME = /^[A-Za-z0-9_]{1,15}$/;

export function parsePostId(value: string): string {
  const trimmed = value.trim();
  const fromUrl = trimmed.match(/status(?:es)?\/([0-9]{1,19})(?:\b|\/|$)/);
  const id = fromUrl?.[1] ?? trimmed;
  if (!POST_ID.test(id)) {
    throw new UsageError("Post id must be a numeric id or a status URL");
  }
  return id;
}

export function parseUsername(value: string): string {
  const name = value.trim().replace(/^@/, "");
  if (!USERNAME.test(name)) {
    throw new UsageError("Username must be 1 to 15 letters, numbers, or underscores");
  }
  return name;
}

export function parseLimit(value: string | undefined, fallback = 10): number {
  if (value === undefined) return fallback;
  if (!/^[0-9]+$/.test(value)) {
    throw new UsageError("Limit must be a whole number from 1 to 100");
  }
  const limit = Number(value);
  if (limit < 1 || limit > 100) {
    throw new UsageError("Limit must be a whole number from 1 to 100");
  }
  return limit;
}

export function parseScopes(value: string): string[] {
  return value
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);
}
