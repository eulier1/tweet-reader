export type PublicMetrics = {
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
};

export type AuthorView = {
  id: string;
  username: string;
  name: string;
};

export type PostView = {
  id: string;
  text: string;
  createdAt: string | null;
  author: AuthorView | null;
  metrics: PublicMetrics | null;
  url: string;
};

export type UserMetrics = {
  followers: number;
  following: number;
  posts: number;
};

export type UserView = {
  id: string;
  username: string;
  name: string;
  description: string | null;
  metrics: UserMetrics | null;
};

export type TokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
};
