import { beforeEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry, command } from "../command.js";
import { buildEventRegistry, event } from "../event.js";
import { EventLog } from "../event-log.js";
import {
  emitExternal,
  emitExternalBatch,
  externalCommand,
  sendExternal,
} from "../external-append.js";

const Tick = event("Tick", z.object({ n: z.number() }));
const Summarize = command("Summarize", z.object({ topic: z.string() }));

let log: EventLog;
beforeEach(() => {
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Tick }),
    commands: buildCommandRegistry({ Summarize }),
  });
});

describe("emitExternal", () => {
  test("appends the validated event under the default origin", async () => {
    const appended = await emitExternal(log, { type: "Tick", payload: { n: 1 } }, "http");
    expect(appended).toMatchObject({ type: "Tick", payload: { n: 1 }, origin: "http" });
  });

  test.each([
    ["reserved_event_type", { type: "stelis.Started", payload: {} }],
    ["unknown_event_type", { type: "Tock", payload: {} }],
    ["invalid_payload", { type: "Tick", payload: { n: "one" } }],
    ["reserved_origin", { type: "Tick", payload: { n: 1 }, origin: "workflow:flow:1" }],
    ["reserved_origin", { type: "Tick", payload: { n: 1 }, origin: "handler:Summarize" }],
  ])("refuses with %s", async (code, entry) => {
    await expect(emitExternal(log, entry, "http")).rejects.toMatchObject({ code });
  });

  test("a batch carries one origin and one run", async () => {
    const tick = (fields: object) => ({ type: "Tick", payload: { n: 1 }, ...fields });
    await expect(
      emitExternalBatch(log, [tick({ origin: "a" }), tick({ origin: "b" })], "http"),
    ).rejects.toMatchObject({ code: "mixed_origins" });
    await expect(
      emitExternalBatch(log, [tick({ runId: "r1" }), tick({ runId: "r2" })], "http"),
    ).rejects.toMatchObject({ code: "mixed_runs" });
    const appended = await emitExternalBatch(log, [tick({ runId: "r1" }), tick({})], "http");
    expect(appended.map((envelope) => envelope.runId)).toEqual(["r1", "r1"]);
  });

  test("names the index of the entry a batch refuses", async () => {
    await expect(
      emitExternalBatch(
        log,
        [
          { type: "Tick", payload: { n: 1 } },
          { type: "Tick", payload: {} },
        ],
        "http",
      ),
    ).rejects.toThrow(/at index 1/);
  });
});

describe("sendExternal", () => {
  test("appends a registered command", async () => {
    const sent = await sendExternal(log, { type: "Summarize", payload: { topic: "x" } }, "ui");
    expect(sent).toMatchObject({ kind: "command", type: "Summarize", origin: "ui" });
  });

  test("refuses an event type sent as a command", () => {
    expect(() => externalCommand(log, { type: "Tick", payload: { n: 1 } }, "ui")).toThrow(
      expect.objectContaining({ code: "unknown_command_type" }),
    );
  });
});
