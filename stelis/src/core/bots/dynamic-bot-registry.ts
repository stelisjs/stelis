import { z } from "zod";
import { uuidv7 } from "uuidv7";
import type { Envelope } from "../events/event.js";
import type { EventLog } from "../events/event-log.js";
import { ConcurrencyError } from "../events/ports.js";
import {
  BotSettingsUpdated,
  DynamicBotCreated,
  DynamicBotUpdated,
} from "../system/stelis-events.js";
import { BOT_AVATAR_IDS, defaultBotAvatar, randomBotAvatar } from "./bot-avatars.js";
import { configureBot, type BotDef } from "./bot.js";
import {
  dynamicBotPromptDefaults,
  instantiateDynamicBot,
  type DynamicBotTemplateDef,
} from "./dynamic-bot.js";

import { previewDynamicBot, type DynamicBotPreview } from "./dynamic-bot-preview.js";
import { reason } from "../../shared/reason.js";

export type DynamicBotRefusal =
  | "unknown_dynamic_bot"
  | "unknown_bot_template"
  | "no_bot_settings"
  | "invalid_bot_config"
  | "bot_update_conflict"
  | "bot_preview_failed";

export class DynamicBotError extends Error {
  readonly code: DynamicBotRefusal;
  readonly details?: unknown;
  constructor(code: DynamicBotRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "DynamicBotError";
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
export type DynamicBotInstance = DynamicBotSettings & { id: string; version: number };

const updateBotSettingsInput = z.strictObject({
  config: z.record(z.string(), z.json()).default({}),
  withinMs: z.number().nonnegative().optional(),
  version: z.number().int().nonnegative(),
});

export interface BotSettings {
  configurable: ReturnType<typeof configSchema>;
  config: Record<string, unknown>;
  withinMs?: number;
  version: number;
}

const SETTINGS_EVENTS = [DynamicBotCreated, DynamicBotUpdated, BotSettingsUpdated];

const updateDynamicBotInput = z.strictObject({
  name: z.string().trim().min(1),
  template: z.string().min(1),
  config: z.record(z.string(), z.json()).default({}),
  newSessionPrompt: z.string().optional(),
  reopenedSessionPrompt: z.string().optional(),
  withinMs: z.number().nonnegative().optional(),
  avatar: z.enum(BOT_AVATAR_IDS).optional(),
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
  readonly #defined: ReadonlyMap<string, BotDef>;
  readonly #configSchemas: ReadonlyMap<string, ReturnType<typeof configSchema>>;
  readonly #settings = new Map<string, { position: number; version: number }>();
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    bots: readonly BotDef[];
    templates: readonly DynamicBotTemplateDef[];
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#warn = options.warn ?? (() => {});
    this.#defined = new Map(options.bots.map((bot) => [bot.id, bot]));
    this.#configSchemas = new Map(
      options.bots.filter(hasSettings).map((bot) => [bot.id, configSchema(bot.configurable)]),
    );
    for (const bot of options.bots) {
      this.#bots.set(bot.id, bot);
    }
    for (const template of options.templates) {
      this.#templates.set(template.name, template);
    }
    this.#templateViews = options.templates.map(templateView);
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("DynamicBotRegistry is already started.");
    }
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (!SETTINGS_EVENTS.some((type) => type.is(event))) {
        return;
      }
      if (replaying) {
        pending.push(event);
      } else {
        this.#apply(event);
      }
    });
    try {
      for await (const event of this.#log.read({
        types: SETTINGS_EVENTS.map((type) => type.name),
      })) {
        this.#apply(event);
      }
      for (const event of pending) {
        this.#apply(event);
      }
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

  knows(id: string): boolean {
    return this.#bots.has(id) || this.#records.has(id);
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

  sessionGeneration(id: string): number | undefined {
    return this.#records.get(id)?.sessionGeneration;
  }

  templates() {
    return this.#templateViews;
  }

  settings(id: string): BotSettings | undefined {
    const configurable = this.#configSchemas.get(id);
    if (!configurable) {
      return undefined;
    }
    const bot = this.#bots.get(id)!;
    return {
      configurable,
      config: bot.config,
      ...(bot.reopenSession ? { withinMs: bot.reopenSession.withinMs } : {}),
      version: this.#settings.get(id)?.version ?? 0,
    };
  }

  async updateSettings(id: string, input: unknown): Promise<BotSettings> {
    const defined = this.#defined.get(id);
    if (!defined || !hasSettings(defined)) {
      throw new DynamicBotError("no_bot_settings", `Bot "${id}" has no settings.`);
    }
    const parsed = updateBotSettingsInput.safeParse(input);
    if (!parsed.success) {
      throw new DynamicBotError(
        "invalid_bot_config",
        "Bot settings require the saved version and valid values.",
        parsed.error.issues,
      );
    }
    const { version, ...settings } = parsed.data;
    if (settings.withinMs !== undefined && !defined.reopenSession) {
      throw new DynamicBotError("invalid_bot_config", `Bot "${id}" does not reopen sessions.`);
    }
    try {
      configureBot(defined, settings);
    } catch (error) {
      if (!(error instanceof z.ZodError)) {
        throw error;
      }
      throw new DynamicBotError(
        "invalid_bot_config",
        `Invalid settings for bot "${id}".`,
        error.issues.map((issue) => ({ ...issue, path: ["config", ...issue.path] })),
      );
    }
    try {
      const [event] = await this.#log.append(BotSettingsUpdated.create({ id, ...settings }), {
        origin: "api",
        streamId: `bot-settings:${id}`,
        expectedVersion: version,
      });
      this.#apply(event!);
      return this.settings(id)!;
    } catch (error) {
      if (error instanceof ConcurrencyError) {
        throw new DynamicBotError(
          "bot_update_conflict",
          "Bot settings changed. Reopen the settings and try again.",
        );
      }
      throw error;
    }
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
    if (!previous) {
      throw new DynamicBotError("unknown_dynamic_bot", `Dynamic bot "${id}" does not exist.`);
    }
    const parsed = updateDynamicBotInput.safeParse(input);
    if (!parsed.success) {
      throw new DynamicBotError(
        "invalid_bot_config",
        "Bot updates require the saved version and valid settings.",
        parsed.error.issues,
      );
    }
    const { version, id: suppliedId, ...settings } = parsed.data;
    if (suppliedId !== undefined && suppliedId !== id) {
      throw new DynamicBotError("invalid_bot_config", "Bot IDs cannot be changed.");
    }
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
      if (error instanceof ConcurrencyError) {
        throw new DynamicBotError(
          "bot_update_conflict",
          "Bot settings changed. Reopen the editor and try again.",
        );
      }
      throw error;
    }
  }

  async preview(input: unknown, stelisUrl: string): Promise<DynamicBotPreview> {
    const { bot } = this.#prepare(input);
    try {
      return await previewDynamicBot(bot, stelisUrl);
    } catch (error) {
      throw new DynamicBotError(
        "bot_preview_failed",
        `Could not prepare command preview: ${reason(error)}`,
      );
    }
  }

  #prepare(input: unknown): { instance: DynamicBotSettings; bot: BotDef } {
    const parsed = createDynamicBotInput.safeParse(input);
    if (!parsed.success) {
      throw new DynamicBotError(
        "invalid_bot_config",
        "Invalid dynamic bot input.",
        parsed.error.issues,
      );
    }
    const instance = parsed.data;
    const template = this.#templates.get(instance.template);
    if (!template) {
      throw new DynamicBotError(
        "unknown_bot_template",
        `Unknown dynamic bot template "${instance.template}".`,
      );
    }
    if (instance.withinMs !== undefined && !template.reopenSession) {
      throw new DynamicBotError(
        "invalid_bot_config",
        `Template "${template.name}" does not support reopening sessions.`,
      );
    }
    try {
      return {
        instance,
        bot: instantiateDynamicBot(template, "preview", instance.name, instance.config, instance),
      };
    } catch (error) {
      if (!(error instanceof z.ZodError)) {
        throw error;
      }
      throw new DynamicBotError(
        "invalid_bot_config",
        `Invalid configuration for template "${instance.template}".`,
        error.issues,
      );
    }
  }

  #duplicate(id: string): Error {
    return new Error(`Bot ID "${id}" is already in use.`);
  }

  #applySettings(event: Envelope<z.output<typeof BotSettingsUpdated.schema>>): void {
    const { id, ...settings } = event.payload;
    const previous = this.#settings.get(id);
    if ((previous?.position ?? -1) >= event.position) {
      return;
    }
    this.#settings.set(id, {
      position: event.position,
      version: event.version ?? (previous?.version ?? 0) + 1,
    });
    const defined = this.#defined.get(id);
    if (!defined) {
      return this.#warn(`Saved settings name bot "${id}", which is not configured.`);
    }
    try {
      this.#bots.set(id, configureBot(defined, settings));
    } catch (error) {
      this.#bots.set(id, defined);
      this.#warn(
        `Bot "${id}" saved settings are invalid, so it runs with its defaults: ${reason(error)}`,
      );
    }
  }

  #apply(event: Envelope): void {
    if (BotSettingsUpdated.is(event)) {
      return this.#applySettings(event);
    }
    if (!DynamicBotCreated.is(event) && !DynamicBotUpdated.is(event)) {
      return;
    }
    const instance = event.payload;
    const { id } = instance;
    const previous = this.#records.get(id);
    if ((previous?.position ?? -1) >= event.position) {
      return;
    }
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
      if (!template) {
        throw new Error(`Template "${instance.template}" is not configured.`);
      }
      if ((!existing && this.#bots.has(id)) || this.#defined.has(id)) {
        throw this.#duplicate(id);
      }
      this.#bots.set(
        id,
        instantiateDynamicBot(template, id, instance.name, instance.config, instance),
      );
    } catch (error) {
      if (existing && !this.#defined.has(id)) {
        this.#bots.delete(id);
      }
      this.#warn(`Dynamic bot "${id}" is unavailable: ${reason(error)}`);
    }
  }
}

function hasSettings(bot: BotDef): boolean {
  return Object.keys(bot.configurable).length > 0 || bot.reopenSession !== undefined;
}

function configSchema(configurable: z.ZodRawShape) {
  return z.toJSONSchema(z.strictObject(configurable), { io: "input", unrepresentable: "any" });
}

function templateView(template: DynamicBotTemplateDef) {
  return {
    name: template.name,
    ...dynamicBotPromptDefaults(template),
    reopens: template.reopenSession !== undefined,
    withinMs: template.reopenSession?.withinMs,
    configurable: configSchema(template.configurable),
  };
}
