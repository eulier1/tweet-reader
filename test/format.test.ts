import { describe, expect, it } from "vitest";
import { formatAge, formatPost, formatUser } from "../src/format.js";
import type { PostView, UserView } from "../src/x/types.js";

const now = Date.parse("2026-12-05T12:00:00.000Z");

describe("formatAge", () => {
  it("uses short relative units", () => {
    expect(formatAge("2026-12-05T12:00:00.000Z", now)).toBe("just now");
    expect(formatAge("2026-12-05T11:00:00.000Z", now)).toBe("1h");
    expect(formatAge("2026-12-03T12:00:00.000Z", now)).toBe("2d");
    expect(formatAge("2026-11-01T12:00:00.000Z", now)).toBe("2026-11-01");
  });
});

describe("formatPost", () => {
  it("prints the author, text, counts, and URL", () => {
    const post: PostView = {
      id: "100",
      text: "hello",
      createdAt: "2026-12-05T11:00:00.000Z",
      author: { id: "9", username: "ada", name: "Ada" },
      metrics: { likes: 1, reposts: 2, replies: 3, quotes: 4 },
      url: "https://x.com/ada/status/100",
    };
    expect(formatPost(post, now)).toBe(
      [
        "@ada · 1h",
        "hello",
        "3 replies · 2 reposts · 1 likes",
        "https://x.com/ada/status/100",
      ].join("\n"),
    );
  });
});

describe("formatUser", () => {
  it("prints the account summary", () => {
    const user: UserView = {
      id: "9",
      username: "ada",
      name: "Ada Lovelace",
      description: "analyst",
      metrics: { followers: 10, following: 2, posts: 5 },
    };
    expect(formatUser(user)).toContain("@ada");
    expect(formatUser(user)).toContain("10 followers · 2 following · 5 posts");
  });
});
