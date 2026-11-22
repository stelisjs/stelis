export const TIMESTAMP_HEADER = "x-stelis-timestamp";
export const SIGNATURE_HEADER = "x-stelis-signature";

export const SIGNATURE_MAX_AGE_MS = 5 * 60_000;

const encoder = new TextEncoder();

async function hmac(
  token: string,
  timestamp: string,
  body: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${timestamp}.${body}`),
    ),
  );
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function signatureHeaders(
  token: string,
  body: string,
  now = Date.now(),
): Promise<Record<string, string>> {
  const timestamp = String(now);
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: hex(await hmac(token, timestamp, body)),
  };
}

export async function refuseSignature(
  token: string,
  headers: Headers,
  body: string,
  now = Date.now(),
): Promise<string | undefined> {
  const timestamp = headers.get(TIMESTAMP_HEADER);
  const signature = headers.get(SIGNATURE_HEADER);
  if (timestamp === null || signature === null) {
    return `The request is not signed: it needs ${TIMESTAMP_HEADER} and ${SIGNATURE_HEADER}.`;
  }
  const at = Number(timestamp);
  if (!Number.isFinite(at) || Math.abs(now - at) > SIGNATURE_MAX_AGE_MS) {
    return "The request's timestamp is more than five minutes from now.";
  }
  const expected = hex(await hmac(token, timestamp, body));
  if (!sameText(expected, signature.toLowerCase())) {
    return "The request's signature does not match its body and the app token.";
  }
  return undefined;
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}
