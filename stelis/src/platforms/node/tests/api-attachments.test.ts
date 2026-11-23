import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uuidv7 } from "uuidv7";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import type {
  ApiAttachments,
  AttachmentUpload,
} from "../../../adapters/api-client/attachments.js";
import { FileAttachmentStore } from "../../../adapters/fs/attachment-store.js";
import type { Attachment } from "../../../core/bots/definitions/attachment.js";
import { ApiBackedAttachments } from "../api-attachments.js";

let dir: string;
let local: FileAttachmentStore;
let kept: Map<string, Uint8Array>;
let store: ApiBackedAttachments;

const api = {
  read: async (attachmentId: string) => {
    const bytes = kept.get(attachmentId);
    if (bytes === undefined) {
      throw new Error("Not on the API.");
    }
    return bytes;
  },
  upload: async (files: readonly AttachmentUpload[]) =>
    files.map(({ bytes, filename, mediaType }): Attachment => {
      const attachmentId = uuidv7();
      kept.set(attachmentId, bytes);
      return { attachmentId, filename, mediaType, size: bytes.length };
    }),
} as unknown as ApiAttachments;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "stelis-api-files-"));
  local = new FileAttachmentStore(dir, { dir: "uploads" });
  kept = new Map();
  store = new ApiBackedAttachments(local, api);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("a file the API keeps is copied to this machine's disk when a message carries it", async () => {
  const attachmentId = uuidv7();
  kept.set(attachmentId, new TextEncoder().encode("from the api"));

  await store.fetch([
    { attachmentId, filename: "a.txt", mediaType: "text/plain", size: 12 },
  ]);

  expect(await readFile(store.path(attachmentId), "utf8")).toBe("from the api");
});

test("a file written here goes to the API, and this machine keeps it under the API's id", async () => {
  const [written] = await store.write([
    {
      filename: "out.txt",
      mediaType: "text/plain",
      open: async () =>
        (async function* () {
          yield new TextEncoder().encode("made here");
        })(),
    },
  ]);

  expect(new TextDecoder().decode(kept.get(written!.attachmentId))).toBe(
    "made here",
  );
  expect(await readdir(local.dir)).toEqual([written!.attachmentId]);
  expect(
    new TextDecoder().decode(await store.read(written!.attachmentId)),
  ).toBe("made here");
});

test("reading a file this machine has not seen fetches it from the API", async () => {
  const attachmentId = uuidv7();
  kept.set(attachmentId, new TextEncoder().encode("late"));

  expect(new TextDecoder().decode(await store.read(attachmentId))).toBe("late");
  expect(await readdir(local.dir)).toEqual([attachmentId]);
});
