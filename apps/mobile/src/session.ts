// The encrypted session on the phone: native AES-GCM and secure random from Expo, RSA from node-forge.
import { AESEncryptionKey, aesDecryptAsync, aesEncryptAsync, AESSealedData, getRandomBytes } from "expo-crypto";
import forge from "node-forge";
import { sealedChannel, type Post, type Primitives } from "@trailmate/shared/envelope";

function primitives(serverKey: string): Primitives {
  const rsa = forge.pki.publicKeyFromPem(atob(serverKey));
  const binary = forge.util.binary.raw;
  return {
    random: getRandomBytes,
    seal: async (key, iv, data, aad) => {
      const out = await aesEncryptAsync(data, await AESEncryptionKey.import(key), { nonce: { bytes: iv }, additionalData: aad });
      return { ct: await out.ciphertext(), tag: await out.tag() };
    },
    open: async (key, iv, ct, tag, aad) =>
      aesDecryptAsync(AESSealedData.fromParts(iv, ct, tag), await AESEncryptionKey.import(key), { additionalData: aad, output: "bytes" }) as Promise<Uint8Array>,
    wrap: (data) => binary.decode(rsa.encrypt(binary.encode(data), "RSA-OAEP", {
      md: forge.md.sha256.create(),
      mgf1: { md: forge.md.sha256.create() },
      seed: binary.encode(getRandomBytes(32)), // forge's own random is not used
    })),
  };
}

/** The server's public key is built into the app (`npm run keys:new` writes it for development). */
export function secureChannel(post: Post) {
  let channel: ReturnType<typeof sealedChannel> | undefined;
  return (method: string, path: string, data: unknown, context?: unknown) => {
    const serverKey = process.env.EXPO_PUBLIC_SERVER_KEY;
    // never fall back to sending a password without the envelope
    if (!serverKey) throw new Error("This build has no server key, so it cannot sign in safely");
    channel ??= sealedChannel(primitives(serverKey), post);
    return channel(method, path, data, context);
  };
}
