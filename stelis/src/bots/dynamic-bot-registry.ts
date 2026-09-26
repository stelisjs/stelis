import { z } from "zod";
import { uuidv7 } from "uuidv7";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { ConcurrencyError } from "../event-store/event-store.js";
import {
  botTrigger,
  DynamicBotCreated,
  DynamicBotUpdated,
  type BotTrigger,
} from "../stelisEvents.js";
import { BOT_AVATAR_IDS, defaultBotAvatar, randomBotAvatar } from "./bot-avatars.js";
import type { BotDef } from "./bot.js";
import {
  dynamicBotPromptDefaults,
  instantiateDynamicBot,
  type DynamicBotTemplateDef,
} from "./dynamic-bot.js";

import { previewDynamicBot, type DynamicBotPreview } from "./dynamic-bot-preview.js";
import { reason } from "../client/http.js";
import { unknownTriggerType } from "./bot-triggers.js";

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
  triggers: z.array(botTrigger).optional(),
});

type DynamicBotSettings = z.output<typeof createDynamicBotInput>;
export type DynamicBotInstance = DynamicBotSettings & { id: string; version: number };

const updateDynamicBotInput = createDynamicBotInput.extend({
  id: z.string().min(1).optional(),
  version: z.number().int().positive(),
});

export class DynamicBotRegistry {
  readonly #bots = new Map<string, BotDef>();
  readonly #templates = new Map<string, DynamicBotTemplateDef>();
  readonly #templateViews: readonly ReturnType<typeof templateView>[];
  readonly #records = new Map<
    string,
    {
      settings: DynamicBotSettings & { id: string };
      position: number;
      version: number;
      sessionGeneration?: number;
    }
  >();
  readonly #reserved: ReadonlySet<string>;
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #triggerViews?: { botId: string; triggers: readonly BotTrigger[] }[];
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    bots: readonly BotDef[];
    templates: readonly DynamicBotTemplateDef[];
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#warn = options.warn ?? (() => {});
    this.#reserved = new Set(options.bots.map((bot) => bot.id));
    for (const bot of options.bots) this.#bots.set(bot.id, bot);
    for (const template of options.templates) this.#templates.set(template.name, template);
    // The templates are fixed at construction, so the JSON Schema each one
    // presents is derived once rather than per request.
    this.#templateViews = options.templates.map(templateView);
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

  get(id: string): BotDef | undefined {
    return this.#bots.get(id);
  }

  all(): BotDef[] {
    return [...this.#bots.values()];
  }

  instance(id: string): DynamicBotInstance | undefined {
    const record = this.#records.get(id);
    return (
      record && {
        ...record.settings,
        avatar: record.settings.avatar ?? defaultBotAvatar(id),
        version: record.version,
      }
    );
  }

  // The last template change, reconstructed from the log. Undefined preserves
  // compatibility with sessions recorded before template editing existed.
  sessionGeneration(id: string): number | undefined {
    return this.#records.get(id)?.sessionGeneration;
  }

  templates() {
    return this.#templateViews;
  }

  // Consulted for every appended entry, so it is derived once per bot change.
  triggers(): { botId: string; triggers: readonly BotTrigger[] }[] {
    return (this.#triggerViews ??= [...this.#records].flatMap(([botId, record]) =>
      record.settings.triggers?.length && this.#bots.has(botId)
        ? [{ botId, triggers: record.settings.triggers }]
        : [],
    ));
  }

  async create(input: unknown): Promise<DynamicBotInstance> {
    const { instance: settings } = this.#prepare(input);
    const instance = { ...settings, id: uuidv7(), avatar: settings.avatar ?? randomBotAvatar() };
    const [event] = await this.#log.append(DynamicBotCreated.create(instance), {
      origin: "api",
      streamId: `dynamic-bot:${instance.id}`,
      expectedVersion: 0,
    });
    this.#apply(event!);
    return { ...instance, version: 1 };
  }

  async update(id: string, input: unknown): Promise<DynamicBotInstance> {
    const previous = this.instance(id);
    if (!previous)
      throw new DynamicBotError(404, "unknown_dynamic_bot", `Dynamic bot "${id}" does not exist.`);
    const parsed = updateDynamicBotInput.safeParse(input);
    if (!parsed.success)
      throw new DynamicBotError(
        400,
        "invalid_bot_config",
        "Bot updates require the saved version and valid settings.",
        parsed.error.issues,
      );
    const { version, id: suppliedId, ...settings } = parsed.data;
    if (suppliedId !== undefined && suppliedId !== id)
      throw new DynamicBotError(400, "invalid_bot_config", "Bot IDs cannot be changed.");
    const { instance: prepared } = this.#prepare(settings);
    const instance = { ...prepared, id };
    instance.avatar ??= previous.avatar;
    try {
      const [event] = await this.#log.append(DynamicBotUpdated.create(instance), {
        origin: "api",
        streamId: `dynamic-bot:${id}`,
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
        `Could not prepare command preview: ${reason(error)}`,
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
    for (const trigger of instance.triggers ?? []) {
      const issue = unknownTriggerType(trigger, (kind, type) => this.#log.has(kind, type));
      if (issue) throw new DynamicBotError(400, "invalid_bot_config", `A trigger ${issue}.`);
    }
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
        bot: instantiateDynamicBot(template, "preview", instance.name, instance.config, instance),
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

  #duplicate(id: string): DynamicBotError {
    return new DynamicBotError(409, "bot_id_conflict", `Bot ID "${id}" is already in use.`);
  }

  #apply(event: Envelope): void {
    if (!DynamicBotCreated.is(event) && !DynamicBotUpdated.is(event)) return;
    const instance = event.payload;
    const { id } = instance;
    const previous = this.#records.get(id);
    if ((previous?.position ?? -1) >= event.position) return;
    this.#triggerViews = undefined;
    const existing = previous !== undefined;
    this.#records.set(id, {
      settings: instance,
      position: event.position,
      version: event.version ?? (previous?.version ?? 0) + 1,
      sessionGeneration:
        existing && previous.settings.template !== instance.template
          ? event.position
          : previous?.sessionGeneration,
    });
    try {
      const template = this.#templates.get(instance.template);
      if (!template) throw new Error(`Template "${instance.template}" is not configured.`);
      if ((!existing && this.#bots.has(id)) || this.#reserved.has(id)) throw this.#duplicate(id);
      this.#bots.set(
        id,
        instantiateDynamicBot(template, id, instance.name, instance.config, instance),
      );
    } catch (error) {
      if (existing && !this.#reserved.has(id)) this.#bots.delete(id);
      this.#warn(`Dynamic bot "${id}" is unavailable: ${reason(error)}`);
    }
  }
}

function templateView(template: DynamicBotTemplateDef) {
  return {
    name: template.name,
    ...dynamicBotPromptDefaults(template),
    reopens: template.reopenSession !== undefined,
    withinMs: template.reopenSession?.withinMs,
    configurable: z.toJSONSchema(z.strictObject(template.configurable), {
      io: "input",
      unrepresentable: "any",
    }),
  };
}
