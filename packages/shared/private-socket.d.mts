export const privateSocketProtocol: string;
export function privateSocketProof(sessionKey: string, url: string): string;
export function createPrivateSocketCodec(sessionKey: string, proof: string, isHost: boolean): {
  encode(message: object): Uint8Array<ArrayBuffer>;
  decode(record: Uint8Array): unknown;
};
