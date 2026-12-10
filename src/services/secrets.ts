import crypto from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_BYTES = 12;
const VERSION_PREFIX = "enc:v1:";

function deriveKey(rawKey?: string): Buffer {
  const secret = rawKey ?? process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      "CREDENTIALS_ENCRYPTION_KEY env var must be set (at least 16 characters)."
    );
  }
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

export function encryptCredentialPayload(
  payload: Record<string, unknown>,
  rawKey?: string
): string {
  const key = deriveKey(rawKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${VERSION_PREFIX}${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptCredentialPayload<T = Record<string, unknown>>(
  stored: string,
  rawKey?: string
): T {
  if (!stored.startsWith(VERSION_PREFIX)) {
    throw new Error("Unsupported encrypted credential format.");
  }
  const body = stored.slice(VERSION_PREFIX.length);
  const parts = body.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted credential payload.");
  }

  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(rawKey);
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(dataB64, "base64");

  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");

  return JSON.parse(decrypted) as T;
}
