export interface BucketInfo {
  contentType?: string;
  filename?: string;
}

export interface BucketFile extends BucketInfo {
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

export interface Bucket {
  put(key: string, body: Uint8Array | string, info?: BucketInfo): Promise<void>;
  get(key: string): Promise<BucketFile | undefined>;
  delete(keys: readonly string[]): Promise<void>;
}
