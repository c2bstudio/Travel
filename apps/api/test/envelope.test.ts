import { constants, createCipheriv, createDecipheriv, generateKeyPairSync, publicEncrypt, randomBytes } from "node:crypto";
import forge from "node-forge";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sealedChannel, toB64u, type Primitives, type Reply } from "@trailmate/shared/envelope";
import { app } from "../src/app";
import { pool } from "../src/db";
import { resetSessions } from "../src/envelope";
import { resetLimits } from "../src/http";

const pair = () => generateKeyPairSync("rsa", { modulusLength: 3072 });
const env = (key: ReturnType<typeof pair>) => Buffer.from(key.privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64");
const server = pair();
const publicPem = server.publicKey.export({ type: "spki", format: "pem" }).toString();

const primitives: Primitives = {
  random: (n) => new Uint8Array(randomBytes(n)),
  seal: async (key, iv, data, aad) => {
    const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(aad);
    return { ct: Buffer.concat([cipher.update(data), cipher.final()]), tag: cipher.getAuthTag() };
  },
  open: async (key, iv, ct, tag, aad) => {
    const cipher = createDecipheriv("aes-256-gcm", key, iv).setAAD(aad).setAuthTag(tag);
    return new Uint8Array(Buffer.concat([cipher.update(ct), cipher.final()]));
  },
  wrap: (data) => new Uint8Array(publicEncrypt({ key: publicPem, oaepHash: "sha256", padding: constants.RSA_PKCS1_OAEP_PADDING }, data)),
};

/** Carries the client's messages to the real app and keeps what crossed the wire. */
function wire() {
  const sent: { path: string; method: string; body: string; reply: Reply }[] = [];
  const post = async (path: string, method: string, body: string) => {
    const res = await app.request(`/v1${path}`, { method, body, headers: { "content-type": "application/jose", "x-client": "mobile" } });
    const reply = { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
    sent.push({ path, method, body, reply });
    return reply;
  };
  return { sent, post };
}

const LOGIN = { email: "nobody@example.com", password: "a password nobody has" };

beforeEach(() => {
  resetLimits();
  resetSessions();
  vi.stubEnv("SERVER_RSA_PRIVATE_KEY", env(server));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("encrypted session", () => {
  it("lets one address take only its share of the list of used messages", async () => {
    const { sent, post } = wire();
    const request = sealedChannel(primitives, post);
    await request("POST", "/auth/login", LOGIN);
    const message = sent.at(-1)!;
    // the first message is replayed and refused, but each try counts
    for (let i = 1; i < 600; i++) expect((await post(message.path, message.method, message.body)).status).toBe(400);
    const over = await post(message.path, message.method, message.body);
    expect(over.status).toBe(429);
  });
  it("carries a sign-in with nothing readable on the wire", async () => {
    const { sent, post } = wire();
    const request = sealedChannel(primitives, post);
    expect(await request("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401, body: { title: "Email or password is incorrect" } });
    expect(await request("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401 });
    expect(sent.map((s) => s.path)).toEqual(["/session-key", "/auth/login", "/auth/login"]); // one key exchange
    for (const s of sent) for (const secret of [LOGIN.password, LOGIN.email, "incorrect"]) expect(s.body + s.reply.text).not.toContain(secret);
  });

  it("refuses a repeated, moved, late or altered message", async () => {
    const { sent, post } = wire();
    await sealedChannel(primitives, post)("POST", "/auth/login", LOGIN);
    const used = sent[1]!;
    expect((await post("/auth/login", "POST", used.body)).status).toBe(400);
    expect((await post("/auth/forgot", "POST", used.body)).status).toBe(400);
    const parts = used.body.split(".");
    parts[3] = toB64u(randomBytes(32));
    expect((await post("/auth/login", "POST", parts.join("."))).status).toBe(400);

    let clock = Date.now();
    const late = wire();
    const request = sealedChannel(primitives, late.post, () => clock);
    await request("POST", "/auth/login", LOGIN);
    clock -= 10 * 60_000;
    expect(await request("POST", "/auth/login", LOGIN)).toMatchObject({ status: 400 });
  });

  it("works when the phone's clock is wrong", async () => {
    const request = sealedChannel(primitives, wire().post, () => Date.now() - 86_400_000);
    expect(await request("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401 });
  });

  it("makes a new session key, once, when the server has forgotten it", async () => {
    const { sent, post } = wire();
    const request = sealedChannel(primitives, post);
    await request("POST", "/auth/login", LOGIN);
    resetSessions();
    expect(await request("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401 });
    expect(sent.map((s) => s.reply.status)).toEqual([200, 401, 409, 200, 401]);
  });

  it("refuses to carry on when the server cannot open the key, and accepts the previous key", async () => {
    vi.stubEnv("SERVER_RSA_PRIVATE_KEY", env(pair()));
    const old = wire();
    await expect(sealedChannel(primitives, old.post)("POST", "/auth/login", LOGIN)).rejects.toThrow("not available");
    expect(old.sent).toHaveLength(1); // the password never left
    vi.stubEnv("SERVER_RSA_PRIVATE_KEY_PREVIOUS", env(server));
    expect(await sealedChannel(primitives, wire().post)("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401 });
    vi.stubEnv("SERVER_RSA_PRIVATE_KEY_PREVIOUS", "");
  });

  it("opens what the phone's RSA library wraps", async () => {
    const forged = forge.pki.publicKeyFromPem(publicPem);
    const phone: Primitives = {
      ...primitives,
      wrap: (data) => {
        const out = forged.encrypt(forge.util.binary.raw.encode(data), "RSA-OAEP", {
          md: forge.md.sha256.create(), mgf1: { md: forge.md.sha256.create() },
          seed: forge.util.binary.raw.encode(primitives.random(32)),
        });
        return forge.util.binary.raw.decode(out);
      },
    };
    expect(await sealedChannel(phone, wire().post)("POST", "/auth/login", LOGIN)).toMatchObject({ status: 401 });
  });
});
