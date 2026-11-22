import { beforeEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry, command } from "../definitions/command.js";
import { buildEventRegistry, event } from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { externalCommand, sendExternal } from "../services/external-append.js";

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

describe("sendExternal", () => {
  test("appends a registered command", async () => {
    const sent = await sendExternal(
      log,
      { type: "Summarize", payload: { topic: "x" } },
      "ui",
    );
    expect(sent).toMatchObject({
      kind: "command",
      type: "Summarize",
      origin: "ui",
    });
  });

  test.each([
    ["reserved_command_type", { type: "stelis.Anything", payload: {} }],
    ["unknown_command_type", { type: "Summarise", payload: {} }],
    ["invalid_payload", { type: "Summarize", payload: { topic: 1 } }],
    [
      "reserved_origin",
      {
        type: "Summarize",
        payload: { topic: "x" },
        origin: "process-manager:flow",
      },
    ],
    [
      "reserved_origin",
      {
        type: "Summarize",
        payload: { topic: "x" },
        origin: "handler:Summarize",
      },
    ],
  ])("refuses with %s", (code, entry) => {
    expect(() => externalCommand(log, entry, "ui")).toThrow(
      expect.objectContaining({ code }),
    );
  });

  test("refuses an event type sent as a command", () => {
    expect(() =>
      externalCommand(log, { type: "Tick", payload: { n: 1 } }, "ui"),
    ).toThrow(expect.objectContaining({ code: "unknown_command_type" }));
  });
});
