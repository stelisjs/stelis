import { z } from "zod";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { ConcurrencyError } from "../event-store/event-store.js";
import { DynamicBotCreated, DynamicBotUpdated } from "../stelisEvents.js";
import { BOT_AVATAR_IDS, defaultBotAvatar, randomBotAvatar } from "./bot-avatars.js";
import type { BotDef } from "./bot.js";
import {
  dynamicBotPromptDefaults,
  instantiateDynamicBot,
  type DynamicBotTemplateDef,
} from "./dynamic-bot.js";

import { previewDynamicBot, type DynamicBotPreview } from "./dynamic-bot-preview.js";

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
  newSessionPrompt: z.string().optional(),
  reopenedSessionPrompt: z.string().optional(),
  withinMs: z.number().nonnegative().optional(),
  avatar: z.enum(BOT_AVATAR_IDS).optional(),
});

type DynamicBotSettings = z.output<typeof createDynamicBotInput>;
export type DynamicBotInstance = DynamicBotSettings & { version: number };

const updateDynamicBotInput = createDynamicBotInput.extend({
  version: z.number().int().positive(),
});

export class DynamicBotRegistry {
  readonly #bots = new Map<string, BotDef>();
  readonly #templates = new Map<string, DynamicBotTemplateDef>();
  readonly #instances = new Map<string, DynamicBotSettings>();
  readonly #positions = new Map<string, number>();
  readonly #versions = new Map<string, number>();
  readonly #sessionGenerations = new Map<string, number>();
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
    this.#reserved = new Set([
      ...(options.reservedNames ?? []),
      ...options.bots.map((bot) => bot.name),
    ]);
    for (const bot of options.bots) this.#bots.set(bot.name, bot);
    for (const template of options.templates) this.#templates.set(template.name, template);
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) throw new Error("DynamicBotRegistry is already started.");
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (!DynamicBotCreated.is(event) && !DynamicBotUpdated.is(event)) return;
      if (replaying) pending.push(event);
      else this.#apply(event);
    });
    try {
      for await (const event of this.#log.read({
        types: [DynamicBotCreated.name, DynamicBotUpdated.name],
      })) {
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

  instance(name: string): DynamicBotInstance | undefined {
    const instance = this.#instances.get(name);
    return (
      instance && {
        ...instance,
        avatar: instance.avatar ?? defaultBotAvatar(name),
        version: this.#versions.get(name)!,
      }
    );
  }

  // The last template change, reconstructed from the log. Undefined preserves
  // compatibility with sessions recorded before template editing existed.
  sessionGeneration(name: string): number | undefined {
    return this.#sessionGenerations.get(name);
  }

  templates() {
    return [...this.#templates.values()].map((template) => ({
      name: template.name,
      ...dynamicBotPromptDefaults(template),
      reopens: template.reopenSession !== undefined,
      withinMs: template.reopenSession?.withinMs,
      configurable: z.toJSONSchema(z.strictObject(template.configurable), {
        io: "input",
        unrepresentable: "any",
      }),
    }));
  }

  async create(input: unknown): Promise<DynamicBotInstance> {
    const { instance } = this.#prepare(input);
    instance.avatar ??= randomBotAvatar();
    if (
      this.#bots.has(instance.name) ||
      this.#instances.has(instance.name) ||
      this.#reserved.has(instance.name)
    ) {
      throw this.#duplicate(instance.name);
    }
    try {
      const [event] = await this.#log.append(DynamicBotCreated.create(instance), {
        origin: "api",
        streamId: `dynamic-bot:${instance.name}`,
        expectedVersion: 0,
      });
      this.#apply(event!);
      return { ...instance, version: 1 };
    } catch (error) {
      if (error instanceof ConcurrencyError) throw this.#duplicate(instance.name);
      throw error;
    }
  }

  async update(name: string, input: unknown): Promise<DynamicBotInstance> {
    const previous = this.instance(name);
    if (!previous)
      throw new DynamicBotError(
        404,
        "unknown_dynamic_bot",
        `Dynamic bot "${name}" does not exist.`,
      );
    const parsed = updateDynamicBotInput.safeParse(input);
    if (!parsed.success)
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        "Bot updates require the saved version and valid settings.",
        parsed.error.issues,
      );
    const { version, ...settings } = parsed.data;
    const { instance } = this.#prepare(settings);
    if (instance.name !== name)
      throw new DynamicBotError(400, "invalid_bot_config", "Bot names cannot be changed.");
    instance.avatar ??= previous.avatar;
    try {
      const [event] = await this.#log.append(DynamicBotUpdated.create(instance), {
        origin: "api",
        streamId: `dynamic-bot:${name}`,
        expectedVersion: version,
      });
      this.#apply(event!);
      return { ...instance, version: version + 1 };
    } catch (error) {
      if (error instanceof ConcurrencyError)
        throw new DynamicBotError(
          409,
          "bot_update_conflict",
          "Bot settings changed. Reopen the editor and try again.",
        );
      throw error;
    }
  }

  async preview(input: unknown, stelisUrl: string): Promise<DynamicBotPreview> {
    const { bot } = this.#prepare(input);
    try {
      return await previewDynamicBot(bot, stelisUrl);
    } catch (error) {
      throw new DynamicBotError(
        400,
        "bot_preview_failed",
        `Could not prepare command preview: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  #prepare(input: unknown): { instance: DynamicBotSettings; bot: BotDef } {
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
    if (!template)
      throw new DynamicBotError(
        404,
        "unknown_bot_template",
        `Unknown dynamic bot template "${instance.template}".`,
      );
    if (instance.withinMs !== undefined && !template.reopenSession)
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        `Template "${template.name}" does not support reopening sessions.`,
      );
    try {
      return {
        instance,
        bot: instantiateDynamicBot(template, instance.name, instance.config, instance),
      };
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        `Invalid configuration for template "${instance.template}".`,
        error.issues,
      );
    }
  }

  #duplicate(name: string): DynamicBotError {
    return new DynamicBotError(409, "bot_name_conflict", `Bot name "${name}" is already in use.`);
  }

  #apply(event: Envelope): void {
    if (!DynamicBotCreated.is(event) && !DynamicBotUpdated.is(event)) return;
    const instance = event.payload;
    if ((this.#positions.get(instance.name) ?? -1) >= event.position) return;
    const existing = this.#instances.has(instance.name);
    if (existing && this.#instances.get(instance.name)!.template !== instance.template)
      this.#sessionGenerations.set(instance.name, event.position);
    this.#positions.set(instance.name, event.position);
    this.#versions.set(
      instance.name,
      event.version ?? (this.#versions.get(instance.name) ?? 0) + 1,
    );
    this.#instances.set(instance.name, instance);
    try {
      const template = this.#templates.get(instance.template);
      if (!template) throw new Error(`Template "${instance.template}" is not configured.`);
      if ((!existing && this.#bots.has(instance.name)) || this.#reserved.has(instance.name))
        throw this.#duplicate(instance.name);
      this.#bots.set(
        instance.name,
        instantiateDynamicBot(template, instance.name, instance.config, instance),
      );
    } catch (error) {
      if (existing && !this.#reserved.has(instance.name)) this.#bots.delete(instance.name);
      this.#warn(
        `Dynamic bot "${instance.name}" is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
