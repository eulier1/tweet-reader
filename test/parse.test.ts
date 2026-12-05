import { describe, expect, it } from "vitest";
import { UsageError } from "../src/x/errors.js";
import { parseLimit, parsePostId, parseScopes, parseUsername } from "../src/x/parse.js";

describe("parsePostId", () => {
  it("accepts an id and a status URL", () => {
    expect(parsePostId("1895000000000000000")).toBe("1895000000000000000");
    expect(parsePostId("https://x.com/XDevelopers/status/20")).toBe("20");
    expect(parsePostId("https://twitter.com/jack/statuses/20/")).toBe("20");
  });

  it("rejects handles and blank text", () => {
    expect(() => parsePostId("@ada")).toThrow(UsageError);
    expect(() => parsePostId("")).toThrow(UsageError);
  });
});

describe("parseUsername", () => {
  it("strips a leading @ and rejects spaces", () => {
    expect(parseUsername("@XDevelopers")).toBe("XDevelopers");
    expect(() => parseUsername("has space")).toThrow(UsageError);
  });
});

describe("parseLimit", () => {
  it("defaults to 10 and bounds the value", () => {
    expect(parseLimit(undefined)).toBe(10);
    expect(parseLimit("25")).toBe(25);
    expect(() => parseLimit("0")).toThrow(UsageError);
    expect(() => parseLimit("101")).toThrow(UsageError);
    expect(() => parseLimit("ten")).toThrow(UsageError);
  });
});

describe("parseScopes", () => {
  it("splits on spaces and commas", () => {
    expect(parseScopes("tweet.read, users.read tweet.write")).toEqual([
      "tweet.read",
      "users.read",
      "tweet.write",
    ]);
  });
});
