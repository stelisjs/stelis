import type { BucketInfo, Bucket, BucketFile } from "../ports/bucket.js";

export class MemoryBucket implements Bucket {
  readonly #bucket = new Map<string, { body: Uint8Array } & BucketInfo>();

  async put(
    key: string,
    body: Uint8Array | string,
    info: BucketInfo = {},
  ): Promise<void> {
    this.#bucket.set(key, {
      ...info,
      body:
        typeof body === "string"
          ? new TextEncoder().encode(body)
          : body.slice(),
    });
  }

  async get(key: string): Promise<BucketFile | undefined> {
    const stored = this.#bucket.get(key);
    if (stored === undefined) {
      return undefined;
    }
    const { body, ...info } = stored;
    return {
      ...info,
      bytes: async () => body.slice(),
      text: async () => new TextDecoder().decode(body),
    };
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this.#bucket.delete(key);
    }
  }

  keys(): string[] {
    return [...this.#bucket.keys()];
  }
}
