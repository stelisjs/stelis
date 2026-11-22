import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { PluginNotConfigured } from "stelisjs";
import type { GoogleCalendarOptions } from "./options.js";

export function tokenKey(options: GoogleCalendarOptions): Buffer | undefined {
  const value = options.tokenKey ?? process.env.GOOGLE_TOKEN_KEY;
  if (!value) {
    return undefined;
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new PluginNotConfigured(
      "GOOGLE_TOKEN_KEY must be 32 random bytes in base64, such as the output of openssl rand -base64 32.",
    );
  }
  return key;
}

export function requireTokenKey(options: GoogleCalendarOptions): Buffer {
  const key = tokenKey(options);
  if (!key) {
    throw new PluginNotConfigured(
      "Set GOOGLE_TOKEN_KEY before connecting a Google calendar.",
    );
  }
  return key;
}

export function seal(key: Buffer, token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((part) =>
    part.toString("base64url"),
  );
  return ["v1", ...parts].join(".");
}

export function open(
  key: Buffer | undefined,
  sealed: string | null,
): string | undefined {
  const [version, iv, tag, data] = (sealed ?? "").split(".");
  if (!key || version !== "v1" || !iv || !tag || !data) {
    return undefined;
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}
