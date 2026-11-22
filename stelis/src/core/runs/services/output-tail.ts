import { plainText } from "../../../shared/plain-text.js";

export const OUTPUT_LIMIT_BYTES = 256 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class OutputTail {
  readonly #limit: number;
  #chunks: string[] = [];
  #length = 0;

  constructor(limit = OUTPUT_LIMIT_BYTES) {
    this.#limit = limit;
  }

  write(chunk: string): void {
    this.#chunks.push(chunk);
    this.#length += chunk.length;
    while (
      this.#chunks.length > 1 &&
      this.#length - this.#chunks[0]!.length >= 2 * this.#limit
    ) {
      this.#length -= this.#chunks.shift()!.length;
    }
  }

  text(): string {
    const bytes = encoder.encode(plainText(this.#chunks.join("")));
    if (bytes.byteLength <= this.#limit) {
      return decoder.decode(bytes);
    }
    let start = bytes.byteLength - this.#limit;
    while (start < bytes.byteLength && (bytes[start]! & 0xc0) === 0x80) {
      start += 1;
    }
    return decoder.decode(bytes.subarray(start));
  }
}
