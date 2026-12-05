import type { PostView, UserView } from "./x/types.js";

export function formatPost(post: PostView, now = Date.now()): string {
  const who = post.author ? `@${post.author.username}` : "post";
  const when = post.createdAt ? formatAge(post.createdAt, now) : null;
  const lines = [when ? `${who} · ${when}` : who, post.text];
  if (post.metrics) {
    lines.push(
      `${post.metrics.replies} replies · ${post.metrics.reposts} reposts · ${post.metrics.likes} likes`,
    );
  }
  lines.push(post.url);
  return lines.join("\n");
}

export function formatUser(user: UserView): string {
  const lines = [`@${user.username}`, user.name, `id ${user.id}`];
  if (user.description) lines.push(user.description);
  if (user.metrics) {
    lines.push(
      `${user.metrics.followers} followers · ${user.metrics.following} following · ${user.metrics.posts} posts`,
    );
  }
  return lines.join("\n");
}

export function formatAge(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return iso.slice(0, 10);
}
