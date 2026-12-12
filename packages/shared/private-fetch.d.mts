export function privateFetch(url: string, init: RequestInit, credentials: {
  token: string;
  sessionKey: string;
}): Promise<Response>;
