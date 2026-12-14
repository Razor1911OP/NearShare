export class UnverifiedPrivateResponse extends Error {
  readonly status: number;
  constructor(status: number, cause: unknown);
}

export function privateFetch(url: string, init: RequestInit, credentials: {
  token: string;
  sessionKey: string;
}): Promise<Response>;
