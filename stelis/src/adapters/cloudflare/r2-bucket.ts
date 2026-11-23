import type { R2Bucket } from "@cloudflare/workers-types";
import type {
  BucketInfo,
  Bucket,
  BucketFile,
} from "../../core/runs/ports/bucket.js";

export class R2FileBucket implements Bucket {
  readonly #bucket: R2Bucket;

  constructor(bucket: R2Bucket) {
    this.#bucket = bucket;
  }

  async put(
    key: string,
    body: Uint8Array | string,
    { contentType, filename }: BucketInfo = {},
  ): Promise<void> {
    await this.#bucket.put(key, body, {
      ...(contentType === undefined ? {} : { httpMetadata: { contentType } }),
      ...(filename === undefined ? {} : { customMetadata: { filename } }),
    });
  }

  async get(key: string): Promise<BucketFile | undefined> {
    const object = await this.#bucket.get(key);
    if (object === null) {
      return undefined;
    }
    const contentType = object.httpMetadata?.contentType;
    const filename = object.customMetadata?.["filename"];
    return {
      ...(contentType === undefined ? {} : { contentType }),
      ...(filename === undefined ? {} : { filename }),
      bytes: async () => new Uint8Array(await object.arrayBuffer()),
      text: () => object.text(),
    };
  }

  async delete(keys: readonly string[]): Promise<void> {
    if (keys.length > 0) {
      await this.#bucket.delete([...keys]);
    }
  }
}
