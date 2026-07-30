import { describe, expect, test } from "vitest";
import { z } from "zod";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { EventLog } from "../../event-store/event-log.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { defineFeeder, feederOrigin } from "../feeder.js";
import { logFeederContext } from "../feeder-log.js";

const Tick = event("Tick", z.object({ n: z.number() }));
const Other = event("Other", z.object({}));
const registry = buildEventRegistry({ Tick, Other });

const newLog = () => new EventLog({ store: new MemoryStore(), registry });

describe("defineFeeder", () => {
  test("keeps the name and the start function", () => {
    const start = () => {};
    expect(defineFeeder({ name: "watcher", start })).toEqual({ name: "watcher", start });
  });

  test("refuses a nameless feeder", () => {
    expect(() => defineFeeder({ name: "", start: () => {} })).toThrow(/needs a name/);
  });
});

describe("logFeederContext", () => {
  test("emits with the feeder's origin", async () => {
    const log = newLog();
    const context = logFeederContext(log, "counting", new AbortController().signal);

    const envelope = await context.emit(Tick.create({ n: 1 }));

    expect(envelope.origin).toBe(feederOrigin("counting"));
    expect(envelope.payload).toEqual({ n: 1 });
    expect(envelope.position).toBe(1);
  });

  test("reads back its own history, filtered", async () => {
    const log = newLog();
    const context = logFeederContext(log, "counting", new AbortController().signal);
    await context.emit(Tick.create({ n: 1 }));
    await log.append(Other.create({}), { origin: "test" });
    await context.emit(Tick.create({ n: 2 }));

    const ticks: Envelope[] = [];
    for await (const past of context.events.read({ types: ["Tick"] })) ticks.push(past);

    expect(ticks.map((tick) => tick.payload)).toEqual([{ n: 1 }, { n: 2 }]);
    expect(ticks[0]!.timestamp).toBeInstanceOf(Date);
  });

  // The HTTP emit refuses one too, so the answer cannot depend on the transport.
  test("refuses to emit a system event", async () => {
    const context = logFeederContext(newLog(), "counting", new AbortController().signal);

    await expect(
      context.emit({ type: "orchid.TaskSucceeded", payload: {} }),
    ).rejects.toThrow(/system event/);
  });

  test("reads from a position", async () => {
    const log = newLog();
    const context = logFeederContext(log, "counting", new AbortController().signal);
    await context.emit(Tick.create({ n: 1 }));
    await context.emit(Tick.create({ n: 2 }));

    const seen: Envelope[] = [];
    for await (const past of context.events.read({ fromPosition: 1 })) seen.push(past);

    expect(seen.map((event) => event.payload)).toEqual([{ n: 2 }]);
  });
});
