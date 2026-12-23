// Jetpack's isolate is V8 without the browser's DOM globals. Supply only the
// text operations used by wasm-bindgen and the native entropy consumed by OPAQUE.
if (!globalThis.TextEncoder) {
  globalThis.TextEncoder = class {
    encode(text) {
      const bytes = encodeURIComponent(text).replace(/%([\dA-F]{2})/g, (_, pair) => String.fromCharCode(parseInt(pair, 16)));
      return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0));
    }
  };
}
if (!globalThis.TextDecoder) {
  globalThis.TextDecoder = class {
    decode(input = []) {
      return decodeURIComponent(Array.from(input, (byte) => "%" + byte.toString(16).padStart(2, "0")).join(""));
    }
  };
}
if (!globalThis.atob) {
  globalThis.atob = (encoded) => {
    // The only caller decodes the bundled WASM bytes.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bits = 0;
    let count = 0;
    let result = "";
    for (const character of encoded.replace(/=+$/, "")) {
      const index = alphabet.indexOf(character);
      if (index < 0) throw new TypeError("Invalid bundled WASM encoding.");
      bits = (bits << 6) | index;
      count += 6;
      if (count >= 8) {
        count -= 8;
        result += String.fromCharCode((bits >>> count) & 255);
      }
    }
    return result;
  };
}

let entropy;
let offset = 0;
if (!globalThis.crypto?.getRandomValues) {
  globalThis.crypto = Object.freeze({
    getRandomValues(destination) {
      if (!(destination instanceof Uint8Array) || !entropy || offset + destination.length > entropy.length) {
        throw new Error("Android entropy unavailable.");
      }
      destination.set(entropy.subarray(offset, offset + destination.length));
      offset += destination.length;
      return destination;
    },
  });
}

export async function withNativeEntropy(name, operation) {
  const bytes = new Uint8Array(await android.consumeNamedDataAsArrayBuffer(name));
  if (entropy) throw new Error("An OPAQUE operation is already running.");
  entropy = bytes;
  offset = 0;
  try {
    return await operation();
  } finally {
    bytes.fill(0);
    entropy = undefined;
  }
}
