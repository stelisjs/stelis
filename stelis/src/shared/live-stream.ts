export const LIVE_STREAM_PATH = "/api/stream";

export const LIVE_STREAM_PROTOCOL = "stelis";

const TOKEN_PROTOCOL_PREFIX = "stelis.token.";

export type LiveMessage<Event = unknown, Terminal = unknown> =
  | { type: "snapshot"; position: number; states: Record<string, unknown> }
  | { type: "event"; event: Event }
  | { type: "caught-up" }
  | { type: "terminals"; terminals: Terminal[] };

export interface LiveRequest {
  type: "terminals";
  watch: boolean;
}

export function tokenProtocol(token: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(token)) {
    binary += String.fromCharCode(byte);
  }
  const encoded = btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `${TOKEN_PROTOCOL_PREFIX}${encoded}`;
}

export function isTokenProtocol(protocol: string): boolean {
  return protocol.startsWith(TOKEN_PROTOCOL_PREFIX);
}

export function protocolToken(protocol: string): string | undefined {
  if (!isTokenProtocol(protocol)) {
    return undefined;
  }
  const encoded = protocol.slice(TOKEN_PROTOCOL_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return undefined;
  }
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
      bytes,
    );
  } catch {
    return undefined;
  }
}
