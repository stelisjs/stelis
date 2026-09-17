import { z } from "zod";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { ConcurrencyError } from "../event-store/event-store.js";
import { DynamicBotCreated } from "../stelisEvents.js";
import type { BotDef } from "./bot.js";
import { instantiateDynamicBot, type DynamicBotTemplateDef } from "./dynamic-bot.js";

export class DynamicBotError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "DynamicBotError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const createDynamicBotInput = z.strictObject({
  name: z.string().trim().min(1),
  template: z.string().min(1),
  config: z.record(z.string(), z.json()).default({}),
});

export type DynamicBotInstance = z.output<typeof createDynamicBotInput>;

export class DynamicBotRegistry {
  readonly #bots = new Map<string, BotDef>();
  readonly #templates = new Map<string, DynamicBotTemplateDef>();
  readonly #instances = new Map<string, DynamicBotInstance>();
  readonly #reserved: ReadonlySet<string>;
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    bots: readonly BotDef[];
    templates: readonly DynamicBotTemplateDef[];
    reservedNames?: readonly string[];
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#warn = options.warn ?? (() => {});
    this.#reserved = new Set(options.reservedNames);
    for (const bot of options.bots) this.#bots.set(bot.name, bot);
    for (const template of options.templates) this.#templates.set(template.name, template);
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) throw new Error("DynamicBotRegistry is already started.");
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (!DynamicBotCreated.is(event)) return;
      if (replaying) pending.push(event);
      else this.#apply(event);
    });
    try {
      for await (const event of this.#log.read({ types: [DynamicBotCreated.name] })) {
        this.#apply(event);
      }
      for (const event of pending) this.#apply(event);
      replaying = false;
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  get(name: string): BotDef | undefined {
    return this.#bots.get(name);
  }

  all(): BotDef[] {
    return [...this.#bots.values()];
  }

  templates(): { name: string; configurable: Record<string, unknown> }[] {
    return [...this.#templates.values()].map((template) => ({
      name: template.name,
      configurable: z.toJSONSchema(z.strictObject(template.configurable), {
        io: "input",
        unrepresentable: "any",
      }),
    }));
  }

  async create(input: unknown): Promise<DynamicBotInstance> {
    const parsed = createDynamicBotInput.safeParse(input);
    if (!parsed.success) {
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        "Invalid dynamic bot input.",
        parsed.error.issues,
      );
    }
    const instance = parsed.data;
    const template = this.#templates.get(instance.template);
    if (!template) {
      throw new DynamicBotError(
        404,
        "unknown_bot_template",
        `Unknown dynamic bot template "${instance.template}".`,
      );
    }
    if (
      this.#bots.has(instance.name) ||
      this.#instances.has(instance.name) ||
      this.#reserved.has(instance.name)
    ) {
      throw this.#duplicate(instance.name);
    }
    try {
      instantiateDynamicBot(template, instance.name, instance.config);
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        `Invalid configuration for template "${instance.template}".`,
        error.issues,
      );
    }
    try {
      const [event] = await this.#log.append(DynamicBotCreated.create(instance), {
        origin: "api",
        streamId: `dynamic-bot:${instance.name}`,
        expectedVersion: 0,
      });
      this.#apply(event!);
    } catch (error) {
      if (error instanceof ConcurrencyError) throw this.#duplicate(instance.name);
      throw error;
    }
    return instance;
  }

  #duplicate(name: string): DynamicBotError {
    return new DynamicBotError(409, "bot_name_conflict", `Bot name "${name}" is already in use.`);
  }

  #apply(event: Envelope): void {
    if (!DynamicBotCreated.is(event)) return;
    const instance = event.payload;
    if (this.#instances.has(instance.name)) return;
    this.#instances.set(instance.name, instance);
    try {
      const template = this.#templates.get(instance.template);
      if (!template) throw new Error(`Template "${instance.template}" is not configured.`);
      if (this.#bots.has(instance.name) || this.#reserved.has(instance.name))
        throw this.#duplicate(instance.name);
      this.#bots.set(
        instance.name,
        instantiateDynamicBot(template, instance.name, instance.config),
      );
    } catch (error) {
      this.#warn(
        `Dynamic bot "${instance.name}" is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
