import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry } from "../../eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  event,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  PostSystemMessage,
  stelisCommands,
} from "../../system/commands/stelis-commands.js";
import {
  BotTriggerSet,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { BotTriggerWatcher } from "../services/bot-trigger-watcher.js";

const EntrySaved = event(
  "database.EntrySaved",
  z.object({ table: z.string() }),
);
const events = () => [{ event: EntrySaved, description: "Saved." }];

let log: EventLog;
const watchers: BotTriggerWatcher[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-11T09:00:00.000Z"));
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ ...stelisEvents, EntrySaved }),
    commands: buildCommandRegistry(stelisCommands),
  });
});

afterEach(async () => {
  for (const watcher of watchers.splice(0)) {
    await watcher.stop();
  }
  vi.useRealTimers();
});

async function watch() {
  const watcher = new BotTriggerWatcher({ log, events });
  watchers.push(watcher);
  await watcher.start();
  return watcher;
}

async function posted() {
  const found = [];
  for await (const entry of log.read({
    types: [PostSystemMessage.name],
    kinds: ["command"],
  })) {
    found.push(entry.payload as { content: string; data: unknown });
  }
  return found;
}

const append = async (pending: Parameters<EventLog["append"]>[0]) =>
  (await log.append(pending, { origin: "test" }))[0]!;

test("events left untold when stelis stopped are told once after it starts", async () => {
  await append(
    BotTriggerSet.create({
      bot: "hunter",
      name: "companies",
      on: { event: EntrySaved.name, where: { table: "companies" } },
      message: "Add the jobs.",
    }),
  );
  const first = await watch();
  const saved = await append(EntrySaved.create({ table: "companies" }));
  await vi.advanceTimersByTimeAsync(5_000);
  const last = await append(EntrySaved.create({ table: "companies" }));
  await first.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await posted()).toEqual([]);

  await watch();
  await vi.advanceTimersByTimeAsync(0);
  expect(await posted()).toEqual([
    {
      bot: "hunter",
      content: `Add the jobs.\n\ndatabase.EntrySaved (table: companies) happened since ${saved.timestamp.toISOString()}.`,
      mentions: ["hunter"],
      data: { botTrigger: "companies", position: last.position },
    },
  ]);

  await watchers.pop()!.stop();
  await watch();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await posted()).toHaveLength(1);
});

test("schedule ticks missed while stelis stopped are posted once, then the schedule goes on", async () => {
  await append(
    BotTriggerSet.create({
      bot: "hunter",
      name: "feed",
      on: { schedule: "0 * * * *" },
      message: "Post the new jobs.",
    }),
  );
  const first = await watch();
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(await posted()).toHaveLength(1);
  await first.stop();

  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
  await watch();
  await vi.advanceTimersByTimeAsync(0);
  expect((await posted()).map(({ data }) => data)).toEqual([
    { botTrigger: "feed", scheduledAt: "2026-12-11T10:00:00.000Z" },
    { botTrigger: "feed", scheduledAt: "2026-12-11T11:00:00.000Z" },
  ]);

  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect((await posted()).map(({ data }) => data)).toHaveLength(3);
});
