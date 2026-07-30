import { describe, expect, test } from "vitest";
import {
  MalformedMultipart,
  readMultipart,
  type PartConsumer,
  type PartInfo,
} from "../multipart.js";

const BOUNDARY = "----orchidtest";
const CONTENT_TYPE = `multipart/form-data; boundary=${BOUNDARY}`;

interface Collected {
  part: PartInfo;
  body: string;
}

function body(parts: { name: string; filename?: string; value: string | Buffer }[]): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const filename = part.filename === undefined ? "" : `; filename="${part.filename}"`;
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\ncontent-disposition: form-data; name="${part.name}"${filename}\r\n\r\n`,
      ),
      Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(chunks);
}

// Feeds the body in fixed-size pieces, so a delimiter straddling two chunks is
// the normal case rather than an accident of buffering.
async function* sliced(buffer: Buffer, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < buffer.length; at += size) {
    yield buffer.subarray(at, at + size);
  }
}

async function collect(buffer: Buffer, chunkSize = buffer.length): Promise<Collected[]> {
  const collected: Collected[] = [];
  await readMultipart(sliced(buffer, chunkSize), CONTENT_TYPE, (part): PartConsumer => {
    const chunks: Buffer[] = [];
    return {
      chunk: (data) => chunks.push(Buffer.from(data)),
      end: () => collected.push({ part, body: Buffer.concat(chunks).toString("utf8") }),
    };
  });
  return collected;
}

describe("readMultipart", () => {
  test("reads fields and file parts", async () => {
    const collected = await collect(
      body([
        { name: "phase", value: "claim" },
        { name: "before:src/x.ts", filename: "x.ts", value: "export const x = 1;\n" },
      ]),
    );

    expect(collected).toEqual([
      { part: { name: "phase", filename: undefined, contentType: undefined }, body: "claim" },
      {
        part: { name: "before:src/x.ts", filename: "x.ts", contentType: undefined },
        body: "export const x = 1;\n",
      },
    ]);
  });

  test("reassembles a body split across chunks at every size", async () => {
    const contents = "line one\r\n--not-the-boundary\r\nline two\n";
    const buffer = body([
      { name: "before:a.txt", value: contents },
      { name: "after:a.txt", value: "" },
    ]);

    for (let size = 1; size <= buffer.length; size++) {
      const collected = await collect(buffer, size);
      expect(collected.map((c) => c.body)).toEqual([contents, ""]);
    }
  });

  test("keeps binary bytes intact", async () => {
    const bytes = Buffer.from([0, 1, 2, 13, 10, 45, 45, 0]);
    const collected: Buffer[] = [];
    await readMultipart(
      sliced(body([{ name: "before:bin", value: bytes }]), 3),
      CONTENT_TYPE,
      () => {
        const chunks: Buffer[] = [];
        return {
          chunk: (data) => chunks.push(Buffer.from(data)),
          end: () => collected.push(Buffer.concat(chunks)),
        };
      },
    );
    expect(collected).toEqual([bytes]);
  });

  test("treats content that quotes the boundary as content", async () => {
    // A part whose bytes contain the delimiter followed by neither CRLF nor
    // `--`: only those two bytes tell a boundary from a file that mentions one.
    const contents = `before\r\n--${BOUNDARY}-still-content\r\nafter`;
    const collected = await collect(body([{ name: "before:x.md", value: contents }]), 7);
    expect(collected.map((c) => c.body)).toEqual([contents]);
  });

  test("rejects headers that never terminate", async () => {
    const endless = Buffer.concat([
      Buffer.from(`--${BOUNDARY}\r\ncontent-disposition: form-data; name="x"\r\n`),
      Buffer.from("x-pad: ".padEnd(16 * 1024, "y")),
    ]);
    await expect(collect(endless, 1024)).rejects.toThrow(MalformedMultipart);
  });

  test("rejects a body that ends before the closing boundary", async () => {
    const truncated = body([{ name: "phase", value: "claim" }]).subarray(0, 40);
    await expect(collect(truncated)).rejects.toThrow(MalformedMultipart);
  });

  test("rejects a content-type without a boundary", async () => {
    await expect(
      readMultipart(sliced(Buffer.alloc(0), 1), "application/json", () => {
        throw new Error("unreachable");
      }),
    ).rejects.toThrow(MalformedMultipart);
  });

  test("rejects a part without a name", async () => {
    const raw = Buffer.from(
      `--${BOUNDARY}\r\ncontent-disposition: form-data\r\n\r\nx\r\n--${BOUNDARY}--\r\n`,
    );
    await expect(collect(raw)).rejects.toThrow(MalformedMultipart);
  });
});
