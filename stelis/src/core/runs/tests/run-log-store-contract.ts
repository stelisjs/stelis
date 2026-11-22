import { beforeEach, describe, expect, test } from "vite-plus/test";
import type {
  RunLogPage,
  RunLogQuery,
  RunLogReads,
  RunLogSink,
} from "../ports/run-log.js";

export interface ContractRunLogStore extends RunLogSink, RunLogReads {
  entries(query?: RunLogQuery): Promise<RunLogPage>;
}

export function runLogStoreContract(
  open: () => ContractRunLogStore | Promise<ContractRunLogStore>,
): void {
  let store: ContractRunLogStore;

  beforeEach(async () => {
    store = await open();
  });

  describe("append", () => {
    test("reads back in write order across flushes", async () => {
      await store.append("t1", ["first", "second"]);
      await store.append("t1", ["third"]);
      expect(await store.read("t1")).toEqual(["first", "second", "third"]);
    });

    test("keeps runs apart", async () => {
      await store.append("t1", ["mine"]);
      await store.append("t2", ["yours"]);
      expect(await store.read("t1")).toEqual(["mine"]);
      expect(await store.read("t2")).toEqual(["yours"]);
    });

    test("stores escape sequences as written", async () => {
      const chunk = "\x1b[2m$ claude -p 'do the thing'\x1b[0m\r\n";
      await store.append("t1", [chunk]);
      expect(await store.read("t1")).toEqual([chunk]);
    });

    test("stores a chunk carrying a NUL byte, without it", async () => {
      await store.append("t1", ["before\0after"]);
      expect(await store.read("t1")).toEqual(["beforeafter"]);
    });

    test("writes nothing for an empty batch", async () => {
      await store.append("t1", []);
      expect(await store.read("t1")).toEqual([]);
    });
  });

  describe("read", () => {
    test("is empty for a run that wrote nothing", async () => {
      expect(await store.read("never-worked")).toEqual([]);
    });
  });

  describe("timeline entries", () => {
    test("pages both ways without dropping tied timestamps", async () => {
      await store.append(
        "old-run",
        Array.from({ length: 205 }, (_, i) => `line ${i}`),
      );
      const latest = await store.entries();
      expect(latest.entries).toHaveLength(200);
      expect(latest.hasMore).toBe(true);
      expect(latest.entries[0]!.chunk).toBe("line 204");
      expect(latest.entries[0]!.recordedAt).toBeInstanceOf(Date);
      const older = await store.entries({ before: latest.entries.at(-1)!.id });
      expect(older.entries.map((entry) => entry.chunk)).toEqual([
        "line 4",
        "line 3",
        "line 2",
        "line 1",
        "line 0",
      ]);
      expect(older.hasMore).toBe(false);
      await store.append(
        "new-run",
        Array.from({ length: 205 }, (_, i) => `new ${i}`),
      );
      const forward = await store.entries({ after: latest.entries[0]!.id });
      expect(forward.entries[0]!.chunk).toBe("new 0");
      expect(forward.hasMore).toBe(true);
      const rest = await store.entries({ after: forward.entries.at(-1)!.id });
      expect(rest.entries.map((entry) => entry.chunk)).toEqual([
        "new 200",
        "new 201",
        "new 202",
        "new 203",
        "new 204",
      ]);
      expect(rest.hasMore).toBe(false);
    });

    test("filters exact run IDs before pagination and supports a multi-run story", async () => {
      await store.append("run%", ["root"]);
      await store.append("child", ["child"]);
      await store.append(
        "run-other",
        Array.from({ length: 201 }, () => "unrelated"),
      );
      expect(
        (await store.entries({ runIds: ["run%", "child"] })).entries.map(
          (entry) => entry.chunk,
        ),
      ).toEqual(["child", "root"]);
      expect((await store.entries({ runIds: [] })).entries).toEqual([]);
    });
  });
}
