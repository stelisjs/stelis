import { mkdtemp, readdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { uuidv7 } from "uuidv7";
import { beforeEach, afterEach, expect, test, vi } from "vite-plus/test";
import { FileAttachmentStore } from "../attachment-store.js";
import { ChannelBoard } from "../../../core/bots/services/channel-board.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry } from "../../../core/eventsourcing/definitions/event.js";
import { stelisEvents } from "../../../core/system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";

let dir: string;
let store: FileAttachmentStore;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "attachment-store-"));
  store = new FileAttachmentStore(dir, {
    dir: "files",
    maxFileSize: 4,
    maxFiles: 2,
  });
});
afterEach(async () => await rm(dir, { recursive: true, force: true }));
const source = (bytes: string) => ({
  filename: "../a.txt",
  open: async () => Readable.from([bytes]),
});

test("batch writes enforce configured limits and roll back earlier files on failure", async () => {
  expect(store.dir).toBe(join(dir, "files"));
  const open = vi.fn(source("a").open);
  await expect(
    store.write(Array.from({ length: 3 }, () => ({ open }))),
  ).rejects.toMatchObject({
    tooLarge: true,
  });
  expect(open).not.toHaveBeenCalled();
  await expect(
    store.write([source("ok"), source("12345")]),
  ).rejects.toMatchObject({
    tooLarge: true,
  });
  expect(await readdir(store.dir)).toEqual([]);
  const files = await store.write([source("good"), source("")]);
  expect(files.map((file) => file.size)).toEqual([4, 0]);
  expect(await readFile(store.path(files[0].attachmentId), "utf8")).toBe(
    "good",
  );
});

test("reads a stored attachment back and refuses one it never wrote", async () => {
  const [file] = await store.write([source("tile")]);
  expect(new TextDecoder().decode(await store.read(file!.attachmentId))).toBe(
    "tile",
  );
  await expect(store.read(uuidv7())).rejects.toThrow("Unknown attachment.");
  await expect(store.read("../escape")).rejects.toThrow("Unknown attachment.");
});

test.each(["delayed", "failed", "cancelled"])(
  "%s replay cannot trigger the startup sweep",
  async (mode) => {
    await store.write([source("keep")]);
    const orphan = uuidv7();
    await writeFile(join(store.dir, orphan), "keep");
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(stelisEvents),
    });
    const gate = Promise.withResolvers<void>();
    vi.spyOn(log, "read").mockImplementation(async function* () {
      await gate.promise;
      if (mode === "failed") {
        throw new Error("replay failed");
      }
      yield* [];
    });
    const board = new ChannelBoard({ log });
    const controller = new AbortController();
    const sweep = vi.spyOn(store, "sweep");
    const boot = board.start(controller.signal).then(() => {
      controller.signal.throwIfAborted();
      return store.sweep(board.all());
    });
    const settled = boot.catch(() => {});
    try {
      expect(sweep).not.toHaveBeenCalled();
      expect(await readFile(join(store.dir, orphan), "utf8")).toBe("keep");
      if (mode !== "failed") {
        controller.abort();
      }
      gate.resolve();
      await settled;
      expect(sweep).not.toHaveBeenCalled();
      expect(await readFile(join(store.dir, orphan), "utf8")).toBe("keep");
    } finally {
      board.stop();
    }
  },
);

test("stages the whole batch before publishing any attachment IDs", async () => {
  const files = await store.write([
    source("one"),
    {
      open: async () => {
        const entries = await readdir(store.dir);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatch(/\.tmp$/);
        return Readable.from(["two"]);
      },
    },
  ]);
  expect((await readdir(store.dir)).sort()).toEqual(
    files.map((file) => file.attachmentId).sort(),
  );
});
