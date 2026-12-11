import type {
  Envelope,
  PendingEvent,
} from "../../eventsourcing/definitions/event.js";
import type { PendingCommand } from "../../eventsourcing/definitions/command.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  BotTriggerPaused,
  BotTriggerRemoved,
  BotTriggerSet,
} from "../../system/events/stelis-events.js";
import { PostSystemMessage } from "../../system/commands/stelis-commands.js";
import { commandEnd } from "../../system/projections/command-end.js";
import {
  parseCron,
  type CronSchedule,
} from "../../runs/services/cron-schedule.js";
import { MemoryTimers } from "../../runs/services/memory-timers.js";
import type { Timers } from "../../runs/ports/timers.js";
import { reason } from "../../../shared/reason.js";
import { botOrigin } from "../definitions/bot.js";
import {
  DEFAULT_TRIGGER_QUIET_SECONDS,
  isEventTrigger,
  TRIGGER_FIRES_PER_HOUR,
  TRIGGER_MAX_WAIT_FACTOR,
  triggerSummary,
  type BotTrigger,
  type BotTriggerSpec,
} from "../definitions/bot-trigger.js";

export const BOT_TRIGGER_ORIGIN = "bot-trigger";

const BOT_ORIGIN = botOrigin("");
const TIMER_KEY = "bot-trigger:";
const HOUR_MS = 60 * 60_000;
const DEFINING_TYPES: readonly string[] = [
  BotTriggerSet.name,
  BotTriggerRemoved.name,
  BotTriggerPaused.name,
  PostSystemMessage.name,
];

interface Untold {
  firstAt: Date;
  lastAt: Date;
  lastPosition: number;
}

interface Watched {
  key: string;
  bot: string;
  trigger: BotTrigger;
  setPosition: number;
  setAt: Date;
  told: number;
  fires: number[];
  untold?: Untold;
  schedule?: CronSchedule;
  lastTick?: Date;
  nextAt?: number;
}

export interface BotTriggerWatcherOptions {
  log: EventLog;
  events(bot: string): readonly BotTriggerSpec[] | undefined;
  timers?: Timers;
  warn?: (message: string) => void;
}

export class BotTriggerWatcher {
  readonly #log: EventLog;
  readonly #events: BotTriggerWatcherOptions["events"];
  readonly #timers: Timers;
  readonly #warn: (message: string) => void;
  readonly #watched = new Map<string, Watched>();
  readonly #toolCalls = new Map<string, string>();
  readonly #appending = new Set<Promise<void>>();
  #position = 0;
  #definedThrough = 0;
  #buffer: Envelope[] | undefined;
  #running = false;
  #unsubscribe: (() => void) | undefined;

  constructor(options: BotTriggerWatcherOptions) {
    this.#log = options.log;
    this.#events = options.events;
    this.#timers = options.timers ?? new MemoryTimers();
    this.#warn = options.warn ?? (() => {});
    this.#timers.onFire((key) => this.#fired(key));
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("BotTriggerWatcher is already started.");
    }
    const buffer: Envelope[] = [];
    this.#buffer = buffer;
    this.#unsubscribe = this.#log.subscribe((entry) => {
      if (this.#buffer === undefined) {
        this.#take(entry);
      } else {
        this.#buffer.push(entry);
      }
    });
    try {
      for await (const entry of this.#log.read({
        types: [...DEFINING_TYPES],
        kinds: ["event", "command"],
      })) {
        this.#define(entry, false);
        this.#definedThrough = entry.position;
      }
      const from = this.#earliestUntold();
      if (from !== undefined) {
        for await (const entry of this.#log.read({
          fromPosition: from,
          kinds: ["event", "command"],
        })) {
          this.#take(entry);
        }
      }
    } catch (error) {
      this.stop();
      throw error;
    }
    this.#buffer = undefined;
    for (const entry of buffer) {
      this.#take(entry);
    }
    this.#running = true;
    for (const watched of this.#watched.values()) {
      this.#arm(watched);
    }
  }

  async stop(): Promise<void> {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#buffer = undefined;
    this.#running = false;
    for (const watched of this.#watched.values()) {
      this.#timers.clear(watched.key);
    }
    await Promise.allSettled([...this.#appending]);
  }

  #earliestUntold(): number | undefined {
    const told = [...this.#watched.values()]
      .filter((watched) => isEventTrigger(watched.trigger.on))
      .filter((watched) => watched.trigger.paused === undefined)
      .map((watched) => watched.told);
    return told.length === 0 ? undefined : Math.min(...told);
  }

  #take(entry: Envelope): void {
    if (entry.position <= this.#position) {
      return;
    }
    this.#position = entry.position;
    if (entry.kind === "command" && entry.origin.startsWith(BOT_ORIGIN)) {
      this.#toolCalls.set(entry.id, entry.origin.slice(BOT_ORIGIN.length));
    }
    const ended = commandEnd(entry);
    if (ended !== undefined) {
      this.#toolCalls.delete(ended.commandId);
    }
    if (
      DEFINING_TYPES.includes(entry.type) &&
      entry.position > this.#definedThrough
    ) {
      this.#define(entry, true);
    }
    if (entry.kind === "event") {
      this.#match(entry);
    }
  }

  #define(entry: Envelope, live: boolean): void {
    if (BotTriggerSet.is(entry)) {
      const { bot, ...trigger } = entry.payload;
      const key = keyOf(bot, trigger.name);
      this.#timers.clear(key);
      const watched: Watched = {
        key,
        bot,
        trigger,
        setPosition: entry.position,
        setAt: entry.timestamp,
        told: entry.position,
        fires: [],
        ...(isEventTrigger(trigger.on)
          ? {}
          : { schedule: parseCron(trigger.on.schedule) }),
      };
      this.#watched.set(key, watched);
      if (this.#running) {
        this.#arm(watched);
      }
      return;
    }
    if (BotTriggerRemoved.is(entry)) {
      const key = keyOf(entry.payload.bot, entry.payload.name);
      this.#timers.clear(key);
      this.#watched.delete(key);
      return;
    }
    if (BotTriggerPaused.is(entry)) {
      const watched = this.#watched.get(
        keyOf(entry.payload.bot, entry.payload.name),
      );
      if (watched !== undefined) {
        this.#pause(watched);
      }
      return;
    }
    if (PostSystemMessage.is(entry) && entry.origin === BOT_TRIGGER_ORIGIN) {
      this.#posted(entry, live);
    }
  }

  #posted(
    entry: Envelope<{ bot?: string; data?: Record<string, unknown> }>,
    live: boolean,
  ): void {
    const { bot, data } = entry.payload;
    const name = data?.["botTrigger"];
    const watched =
      bot === undefined || typeof name !== "string"
        ? undefined
        : this.#watched.get(keyOf(bot, name));
    if (watched === undefined || entry.position < watched.setPosition) {
      return;
    }
    const { position, scheduledAt } = data ?? {};
    if (typeof scheduledAt === "string") {
      const tick = new Date(scheduledAt);
      if (watched.lastTick === undefined || tick > watched.lastTick) {
        watched.lastTick = tick;
      }
      return;
    }
    if (typeof position !== "number") {
      return;
    }
    watched.told = Math.max(watched.told, position);
    const at = entry.timestamp.getTime();
    watched.fires = [...watched.fires, at].filter(
      (fired) => fired > at - HOUR_MS,
    );
    if (
      live &&
      watched.trigger.paused === undefined &&
      watched.fires.length > TRIGGER_FIRES_PER_HOUR
    ) {
      this.#pause(watched);
      this.#append(
        `pause the trigger "${watched.trigger.name}"`,
        BotTriggerPaused.create({
          bot: watched.bot,
          name: watched.trigger.name,
        }),
        PostSystemMessage.create({
          bot: watched.bot,
          content: `The trigger "${watched.trigger.name}" fired more than ${TRIGGER_FIRES_PER_HOUR} times in an hour, so it is paused and posts nothing. Setting it again resumes it.`,
        }),
      );
    }
  }

  #pause(watched: Watched): void {
    watched.trigger = { ...watched.trigger, paused: true };
    delete watched.untold;
    this.#timers.clear(watched.key);
  }

  #match(entry: Envelope): void {
    for (const watched of this.#watched.values()) {
      const { on, paused } = watched.trigger;
      if (
        !isEventTrigger(on) ||
        on.event !== entry.type ||
        paused !== undefined ||
        entry.position <= watched.told ||
        !this.#allowed(watched) ||
        !matches(on.where, entry.payload) ||
        (entry.causationId !== undefined &&
          this.#toolCalls.get(entry.causationId) === watched.bot)
      ) {
        continue;
      }
      watched.untold = {
        firstAt: watched.untold?.firstAt ?? entry.timestamp,
        lastAt: entry.timestamp,
        lastPosition: entry.position,
      };
      if (this.#running) {
        this.#arm(watched);
      }
    }
  }

  #allowed(watched: Watched): boolean {
    const { on } = watched.trigger;
    const events = this.#events(watched.bot);
    return (
      events !== undefined &&
      (!isEventTrigger(on) ||
        events.some((spec) => spec.event.name === on.event))
    );
  }

  #arm(watched: Watched): void {
    if (watched.schedule !== undefined) {
      watched.nextAt = watched.schedule
        .next(watched.lastTick ?? watched.setAt)
        .getTime();
      this.#timers.set(watched.key, new Date(watched.nextAt));
      return;
    }
    if (watched.untold !== undefined) {
      this.#timers.set(watched.key, new Date(dueOf(watched)));
    }
  }

  #fired(key: string): void {
    const watched = this.#running ? this.#watched.get(key) : undefined;
    if (watched === undefined) {
      return;
    }
    try {
      if (watched.schedule === undefined) {
        this.#tell(watched);
      } else {
        this.#tick(watched, watched.schedule);
      }
    } catch (error) {
      this.#warn(
        `The trigger "${watched.trigger.name}" of bot "${watched.bot}" failed: ${reason(error)}`,
      );
    }
  }

  #tell(watched: Watched): void {
    const { untold } = watched;
    if (untold === undefined || watched.trigger.paused !== undefined) {
      return;
    }
    const due = dueOf(watched);
    if (Date.now() < due) {
      this.#timers.set(watched.key, new Date(due));
      return;
    }
    delete watched.untold;
    if (!this.#allowed(watched)) {
      return;
    }
    watched.told = untold.lastPosition;
    const { name, on, message } = watched.trigger;
    this.#append(
      `post the message of the trigger "${name}"`,
      PostSystemMessage.create({
        bot: watched.bot,
        content: `${message}\n\n${triggerSummary(on)} happened since ${untold.firstAt.toISOString()}.`,
        mentions: [watched.bot],
        data: { botTrigger: name, position: untold.lastPosition },
      }),
    );
  }

  #tick(watched: Watched, schedule: CronSchedule): void {
    const { nextAt } = watched;
    if (nextAt === undefined) {
      return;
    }
    if (Date.now() < nextAt) {
      this.#timers.set(watched.key, new Date(nextAt));
      return;
    }
    const scheduledAt = new Date(nextAt);
    watched.lastTick = scheduledAt;
    watched.nextAt = schedule.next(new Date()).getTime();
    this.#timers.set(watched.key, new Date(watched.nextAt));
    if (!this.#allowed(watched)) {
      return;
    }
    const { name, message } = watched.trigger;
    this.#append(
      `post the message of the trigger "${name}"`,
      PostSystemMessage.create({
        bot: watched.bot,
        content: message,
        mentions: [watched.bot],
        data: { botTrigger: name, scheduledAt: scheduledAt.toISOString() },
      }),
    );
  }

  #append(what: string, ...pending: (PendingEvent | PendingCommand)[]): void {
    const appended = (async () => {
      for (const entry of pending) {
        await this.#log.append(entry, { origin: BOT_TRIGGER_ORIGIN });
      }
    })()
      .catch((error: unknown) => {
        this.#warn(`Stelis could not ${what}: ${reason(error)}`);
      })
      .finally(() => this.#appending.delete(appended));
    this.#appending.add(appended);
  }
}

function keyOf(bot: string, name: string): string {
  return `${TIMER_KEY}${bot}\u0000${name}`;
}

function dueOf(watched: Watched): number {
  const { untold } = watched;
  const quiet =
    (watched.trigger.quiet ?? DEFAULT_TRIGGER_QUIET_SECONDS) * 1_000;
  return untold === undefined
    ? Infinity
    : Math.min(
        untold.lastAt.getTime() + quiet,
        untold.firstAt.getTime() + quiet * TRIGGER_MAX_WAIT_FACTOR,
      );
}

function matches(
  where: Record<string, unknown> | undefined,
  payload: unknown,
): boolean {
  const fields = (payload ?? {}) as Record<string, unknown>;
  return Object.entries(where ?? {}).every(
    ([field, value]) => fields[field] === value,
  );
}
