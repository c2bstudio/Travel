// Development key pair for the encrypted session: private half into .env, public half into the app's
// .env.local (both ignored by git). `--rotate` keeps the old private key accepted.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const value = (text, name) => new RegExp(`^${name}=(.+)$`, "m").exec(text)?.[1];
const set = (file, pairs) => {
  const kept = read(file).split(/\r?\n/).filter((l) => l && !pairs.some(([name]) => l.startsWith(`${name}=`)));
  writeFileSync(file, [...kept, ...pairs.map(([name, v]) => `${name}=${v}`), ""].join("\n"));
};
const b64 = (pem) => Buffer.from(pem).toString("base64");

let current = value(read(".env"), "SERVER_RSA_PRIVATE_KEY");
if (!current || process.argv.includes("--rotate")) {
  const made = b64(generateKeyPairSync("rsa", { modulusLength: 3072 }).privateKey.export({ type: "pkcs8", format: "pem" }));
  set(".env", [["SERVER_RSA_PRIVATE_KEY", made], ...(current ? [["SERVER_RSA_PRIVATE_KEY_PREVIOUS", current]] : [])]);
  current = made;
}
const pub = createPublicKey(createPrivateKey(Buffer.from(current, "base64").toString("utf8"))).export({ type: "spki", format: "pem" });
set("apps/mobile/.env.local", [["EXPO_PUBLIC_SERVER_KEY", b64(pub)]]);
console.log("keys ready: private key in .env, public key in apps/mobile/.env.local");
