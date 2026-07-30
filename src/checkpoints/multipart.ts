// A minimal streaming `multipart/form-data` reader.
//
// Hand-rolled rather than pulling in busboy: the one producer is Orchid's own
// CLI, so the exotic corners of RFC 7578 (nested multipart, `content-transfer-
// encoding`, non-CRLF line endings) never arrive, and the framework already owns
// its event store and HTTP layer rather than depending on one.

// Bodies are consumed part by part: a part's chunks are handed to the consumer
// the handler returns, so a caller can cap or drop a part without buffering it.
export interface PartInfo {
  // The part's `content-disposition` name — for a file part, `<side>:<path>`.
  name: string;
  filename?: string;
  contentType?: string;
}

export interface PartConsumer {
  chunk(data: Buffer): void;
  end(): void;
}

export type PartHandler = (part: PartInfo) => PartConsumer;

export class MalformedMultipart extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MalformedMultipart";
  }
}

const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");
const DASH_DASH = Buffer.from("--");

// A part's headers are buffered whole, so a producer that opens a part and never
// terminates its headers would otherwise grow the buffer without limit.
const MAX_HEADER_BYTES = 8 * 1024;

// What sits at a candidate boundary: the start of another part, the end of the
// body, content that merely looks like a boundary, or too few bytes to tell yet.
type Boundary =
  | { at: number; close: boolean }
  | { at: number; pending: true }
  | undefined;

/**
 * Reads `source` as a multipart body, invoking `onPart` at each part's headers
 * and feeding that part's bytes to the consumer it returns. Resolves once the
 * closing boundary is seen; throws {@link MalformedMultipart} otherwise.
 */
export async function readMultipart(
  source: AsyncIterable<Uint8Array>,
  contentType: string,
  onPart: PartHandler,
): Promise<void> {
  const delimiter = Buffer.from(`\r\n--${boundaryOf(contentType)}`);
  // The opening boundary is the only one not preceded by a CRLF; seeding the
  // buffer with one lets every boundary match the same delimiter.
  let buffer: Buffer = Buffer.from(CRLF);
  let state: "seek" | "headers" | "body" = "seek";
  let consumer: PartConsumer | undefined;
  let closed = false;

  // The first real boundary in `buffer`, skipping any run of bytes that matches
  // the delimiter without being one — file contents may quote a boundary, and
  // only the two bytes after it say whether it opens a part or closes the body.
  const nextBoundary = (): Boundary => {
    let at = buffer.indexOf(delimiter);
    while (at !== -1) {
      const rest = at + delimiter.length;
      if (buffer.length < rest + 2) return { at, pending: true };
      if (buffer.compare(CRLF, 0, 2, rest, rest + 2) === 0) return { at, close: false };
      if (buffer.compare(DASH_DASH, 0, 2, rest, rest + 2) === 0) return { at, close: true };
      at = buffer.indexOf(delimiter, rest);
    }
    return undefined;
  };

  // Consumes as much of `buffer` as the current state can decide on, and returns
  // once it needs more bytes (or the closing boundary has been seen).
  const drain = (): void => {
    while (!closed) {
      if (state === "seek") {
        const found = nextBoundary();
        if (found === undefined) {
          // A delimiter may be split across chunks, so keep back the longest
          // possible prefix of one.
          buffer = buffer.subarray(Math.max(0, buffer.length - delimiter.length + 1));
          return;
        }
        if ("pending" in found) return;
        if (found.close) {
          closed = true;
          return;
        }
        buffer = buffer.subarray(found.at + delimiter.length + 2);
        state = "headers";
        continue;
      }

      if (state === "headers") {
        const at = buffer.indexOf(HEADER_END);
        if (at === -1) {
          if (buffer.length > MAX_HEADER_BYTES) {
            throw new MalformedMultipart("Part headers are unterminated.");
          }
          return;
        }
        const headers = buffer.subarray(0, at).toString("utf8");
        buffer = buffer.subarray(at + HEADER_END.length);
        consumer = onPart(partInfo(headers));
        state = "body";
        continue;
      }

      const found = nextBoundary();
      if (found === undefined || "pending" in found) {
        // Everything before the earliest byte that could still open a boundary
        // is content; the rest waits for the next chunk to decide.
        const keep = found === undefined ? delimiter.length - 1 : buffer.length - found.at;
        if (buffer.length > keep) {
          consumer!.chunk(buffer.subarray(0, buffer.length - keep));
          buffer = buffer.subarray(buffer.length - keep);
        }
        return;
      }
      consumer!.chunk(buffer.subarray(0, found.at));
      consumer!.end();
      consumer = undefined;
      // The delimiter itself is left for `seek`, which decides what follows it.
      buffer = buffer.subarray(found.at);
      state = "seek";
    }
  };

  for await (const chunk of source) {
    buffer = Buffer.concat([buffer, Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)]);
    drain();
    if (closed) return;
  }
  throw new MalformedMultipart("Body ended before the closing boundary.");
}

// `multipart/form-data; boundary=…`, quoted or not.
function boundaryOf(contentType: string): string {
  const match = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!contentType.toLowerCase().startsWith("multipart/form-data") || boundary === undefined) {
    throw new MalformedMultipart(
      "Content-Type must be multipart/form-data with a boundary parameter.",
    );
  }
  return boundary;
}

function partInfo(rawHeaders: string): PartInfo {
  let disposition = "";
  let contentType: string | undefined;
  for (const line of rawHeaders.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const header = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (header === "content-disposition") disposition = value;
    else if (header === "content-type") contentType = value;
  }

  const name = dispositionParam(disposition, "name");
  if (name === undefined) {
    throw new MalformedMultipart("Part is missing a content-disposition name.");
  }
  return { name, filename: dispositionParam(disposition, "filename"), contentType };
}

function dispositionParam(disposition: string, param: string): string | undefined {
  const match = new RegExp(`;\\s*${param}=(?:"([^"]*)"|([^;]*))`, "i").exec(disposition);
  return match?.[1] ?? match?.[2]?.trim();
}
