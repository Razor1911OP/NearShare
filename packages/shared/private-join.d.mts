export type PairResult = {
  token?: string;
  pending?: string;
  expiresAt: number;
  host?: { deviceName?: string };
};
export function startPrivateJoin(
  post: (path: string, body: object) => Promise<unknown>,
  code: string,
  device: { deviceId: string; name: string },
): Promise<{ sessionKey: string; result: PairResult; claim: (pending: string) => Promise<PairResult> }>;
