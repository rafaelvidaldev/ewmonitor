import { describe, expect, it } from "vitest";
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
} from "../secrets.js";

describe("secrets (AES-256-GCM encryption for provider_secrets)", () => {
  const key = "test-master-key-for-energiewende-32bytes!";

  it("encrypts and decrypts credentials cleanly with unique random IVs", () => {
    const original = { userName: "ew_nb", systemCode: "super-secret-123" };
    const enc1 = encryptCredentialPayload(original, key);
    const enc2 = encryptCredentialPayload(original, key);

    expect(enc1).toMatch(/^enc:v1:/);
    expect(enc1).not.toBe(enc2);
    expect(enc1).not.toContain("super-secret-123");

    const dec = decryptCredentialPayload<typeof original>(enc1, key);
    expect(dec).toEqual(original);
  });

  it("rejects decryption with wrong key", () => {
    const enc = encryptCredentialPayload({ apiKey: "fox-123" }, key);
    expect(() =>
      decryptCredentialPayload(enc, "wrong-master-key-at-least-16-chars")
    ).toThrow();
  });
});
