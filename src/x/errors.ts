export class UsageError extends Error {
  readonly exitCode = 1;

  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export class AuthError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export type ApiProblem = {
  title?: string;
  detail?: string;
  message?: string;
  type?: string;
};

export class XApiError extends Error {
  readonly exitCode = 3;

  constructor(
    message: string,
    readonly status: number,
    readonly problems: ApiProblem[] = [],
  ) {
    super(message);
    this.name = "XApiError";
  }
}
