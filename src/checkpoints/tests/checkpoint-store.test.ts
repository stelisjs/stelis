import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { HttpError } from "../../utils/errors.js";
import {
  assertSafeRelativePath,
  CHANGES_DIR,
  checkpointRef,
  CheckpointStore,
  contentTypeOf,
} from "../checkpoint-store.js";

function root(): string {
  return mkdtempSync(join(tmpdir(), "orchid-changes-"));
}

describe("assertSafeRelativePath", () => {
  test.each([
    "../secret",
    "src/../../secret",
    "/etc/passwd",
    "C:\\windows",
    "src\\x.ts",
    "src//x.ts",
    "./x.ts",
    "",
    "x\0.ts",
  ])("rejects %j", (path) => {
    expect(() => assertSafeRelativePath(path)).toThrow(HttpError);
  });

  test.each(["x.ts", "src/x.ts", "a/b/c/..d.ts", "with space.md", "dot.files/.env.example"])(
    "accepts %j",
    (path) => {
      expect(() => assertSafeRelativePath(path)).not.toThrow();
    },
  );
});

describe("CheckpointStore", () => {
  test("round-trips contents under .changes/<task>/<phase>/<side>/<path>", async () => {
    const dir = root();
    const store = new CheckpointStore(dir);
    await store.write("t-1", "claim", "before", "src/x.ts", Buffer.from("one\n"));
    await store.write("t-1", "claim", "after", "src/x.ts", Buffer.from("two\n"));

    expect(readFileSync(join(dir, CHANGES_DIR, "t-1/claim/before/src/x.ts"), "utf8")).toBe("one\n");
    expect((await store.read("t-1", "claim", "after", "src/x.ts"))?.toString()).toBe("two\n");
  });

  test("keeps each phase's contents apart", async () => {
    const store = new CheckpointStore(root());
    await store.write("t-1", "claim", "before", "src/x.ts", Buffer.from("claimed\n"));
    await store.write("t-1", "success", "before", "src/x.ts", Buffer.from("based\n"));

    expect((await store.read("t-1", "claim", "before", "src/x.ts"))?.toString()).toBe("claimed\n");
    expect((await store.read("t-1", "success", "before", "src/x.ts"))?.toString()).toBe("based\n");
  });

  test("reads nothing for a path that was never written", async () => {
    const store = new CheckpointStore(root());
    expect(await store.read("t-1", "claim", "before", "missing.ts")).toBeUndefined();
  });

  test("reads nothing for a path that names a directory", async () => {
    const store = new CheckpointStore(root());
    await store.write("t-1", "claim", "before", "src/x.ts", Buffer.from("one\n"));

    expect(await store.read("t-1", "claim", "before", "src")).toBeUndefined();
  });

  test("refuses to write outside .changes/", async () => {
    const store = new CheckpointStore(root());
    await expect(
      store.write("t-1", "claim", "before", "../../escape", Buffer.alloc(0)),
    ).rejects.toThrow(HttpError);
    await expect(store.write("../..", "claim", "before", "x.ts", Buffer.alloc(0))).rejects.toThrow(
      HttpError,
    );
  });
});

test("checkpointRef encodes each segment", () => {
  expect(checkpointRef("t-1", "claim", "before", "src/a b#c.ts")).toBe(
    "/changes/t-1/claim/before/src/a%20b%23c.ts",
  );
});

test("contentTypeOf never hands a browser markup to render", () => {
  expect(contentTypeOf("a.json")).toBe("application/json");
  expect(contentTypeOf("a.ts")).toBe("text/plain; charset=utf-8");
  expect(contentTypeOf("a.html")).toBe("text/plain; charset=utf-8");
  expect(contentTypeOf("a.svg")).toBe("text/plain; charset=utf-8");
  expect(contentTypeOf("a.xml")).toBe("text/plain; charset=utf-8");
});
