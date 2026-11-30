import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { event } from "../../../core/eventsourcing/definitions/event.js";
import type { ReadModelDatabase } from "../../../core/eventsourcing/ports/read-model-database.js";
import { defineReadModel } from "../../../read-model/sqlite.js";
import { readModelFiles } from "../read-models.js";

const Ended = event("Ended", z.object({}));
const readModelIn = (file: string) =>
  defineReadModel({
    file,
    events: [Ended],
    schema: "create table ended (id integer)",
    apply: () => {},
  });

let cwd: string;
let opened: ReadModelDatabase[];

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "stelis-read-model-files-"));
  opened = [];
});

afterEach(async () => {
  await Promise.all(opened.map((database) => database.close()));
  rmSync(cwd, { recursive: true, force: true });
});

test("two read models cannot share a file", () => {
  const open = readModelFiles(cwd, { kind: "postgres", url: "unused" });
  opened.push(open(readModelIn("data/totals.db"), "totals"));

  expect(() => open(readModelIn("./data/../data/totals.db"), "sums")).toThrow(
    'Read models "totals" and "sums" both use "./data/../data/totals.db". One file holds one read model.',
  );
});

test("a read model cannot use the log's file", () => {
  const open = readModelFiles(cwd, {
    kind: "sqlite",
    file: join(cwd, "log.db"),
    shown: "log.db",
  });

  expect(() => open(readModelIn("log.db"), "totals")).toThrow(
    `Read model "totals" uses the log's file. A read model needs a file of its own.`,
  );
});
