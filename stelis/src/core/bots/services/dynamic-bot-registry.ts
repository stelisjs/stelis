import { z } from "zod";
import { uuidv7 } from "uuidv7";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import {
  BotSettingsUpdated,
  DynamicBotCreated,
  DynamicBotUpdated,
} from "../../system/events/stelis-events.js";
import { CreateDynamicBot } from "../../system/commands/stelis-commands.js";
import {
  BOT_AVATAR_IDS,
  defaultBotAvatar,
  randomBotAvatar,
} from "../definitions/bot-avatars.js";
import { configureBot, type BotDef, type BotTool } from "../definitions/bot.js";
import {
  instantiateDynamicBot,
  type DynamicBotTemplateDef,
} from "../definitions/dynamic-bot.js";

import {
  previewDynamicBot,
  type DynamicBotPreview,
} from "./dynamic-bot-preview.js";
import { reason } from "../../../shared/reason.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import { DynamicBotError } from "../errors/bot-errors.js";
import type { BotTriggerSpec } from "../definitions/bot-trigger.js";
import type { BotTriggerCatalogue } from "../../config/definitions/plugin.js";

const updateBotSettingsInput = z.strictObject({
  config: z.record(z.string(), z.json()).default({}),
  version: z.number().int().nonnegative(),
});

const updateDynamicBotInput = z.strictObject({
  name: z.string().trim().min(1),
  template: z.string().min(1),
  config: z.record(z.string(), z.json()).default({}),
  prompt: z.string().optional(),
  avatar: z.enum(BOT_AVATAR_IDS).optional(),
  plugins: z.array(z.string().min(1)).default([]),
  id: z.string().min(1).optional(),
  version: z.number().int().positive(),
});

type DynamicBotSettings = z.output<typeof CreateDynamicBot.schema>;
export type DynamicBotInstance = DynamicBotSettings & {
  id: string;
  version: number;
};

export interface BotSettings {
  configurable: ReturnType<typeof configSchema>;
  config: Record<string, unknown>;
  version: number;
}

const SETTINGS_EVENTS = [
  DynamicBotCreated,
  DynamicBotUpdated,
  BotSettingsUpdated,
];

export class DynamicBotRegistry {
  readonly #bots = new Map<string, BotDef>();
  readonly #templates = new Map<string, DynamicBotTemplateDef>();
  readonly #templateViews: readonly ReturnType<typeof templateView>[];
  readonly #records = new Map<
    string,
    {
      settings: Omit<DynamicBotSettings, "plugins"> & {
        id: string;
        plugins?: string[];
      };
      position: number;
      version: number;
    }
  >();
  readonly #defined: ReadonlyMap<string, BotDef>;
  readonly #configSchemas: ReadonlyMap<string, ReturnType<typeof configSchema>>;
  readonly #settings = new Map<string, { position: number; version: number }>();
  readonly #pluginTools: ReadonlyMap<string, readonly BotTool[]>;
  readonly #missingPlugins = new Set<string>();
  readonly #triggers: BotTriggerCatalogue;
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    bots: readonly BotDef[];
    templates: readonly DynamicBotTemplateDef[];
    pluginTools?: ReadonlyMap<string, readonly BotTool[]>;
    botTriggers?: BotTriggerCatalogue;
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#pluginTools = options.pluginTools ?? new Map();
    this.#triggers = options.botTriggers ?? { app: [], plugins: new Map() };
    this.#warn = options.warn ?? (() => {});
    this.#defined = new Map(options.bots.map((bot) => [bot.id, bot]));
    this.#configSchemas = new Map(
      options.bots
        .filter(hasSettings)
        .map((bot) => [bot.id, configSchema(bot.configurable)]),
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
        plugins: record.settings.plugins ?? [],
        version: record.version,
      }
    );
  }

  templates() {
    return this.#templateViews;
  }

  /** The events a bot made in the chat may set a trigger on; `undefined` for any other bot. */
  triggerEvents(id: string): readonly BotTriggerSpec[] | undefined {
    const record = this.#records.get(id);
    if (record === undefined) {
      return undefined;
    }
    const events = new Map<string, BotTriggerSpec>();
    for (const spec of [
      ...this.#triggers.app,
      ...(record.settings.plugins ?? []).flatMap(
        (plugin) => this.#triggers.plugins.get(plugin) ?? [],
      ),
    ]) {
      if (!events.has(spec.event.name)) {
        events.set(spec.event.name, spec);
      }
    }
    return [...events.values()];
  }

  template(name: string): DynamicBotTemplateDef | undefined {
    return this.#templates.get(name);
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
      version: this.#settings.get(id)?.version ?? 0,
    };
  }

  async updateSettings(
    id: string,
    input: unknown,
    emit: Emit,
  ): Promise<BotSettings> {
    const defined = this.#defined.get(id);
    if (!defined || !hasSettings(defined)) {
      throw new DynamicBotError(
        "no_bot_settings",
        `Bot "${id}" has no settings.`,
      );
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
    try {
      configureBot(defined, settings);
    } catch (error) {
      if (!(error instanceof z.ZodError)) {
        throw error;
      }
      throw new DynamicBotError(
        "invalid_bot_config",
        `Invalid settings for bot "${id}".`,
        error.issues.map((issue) => ({
          ...issue,
          path: ["config", ...issue.path],
        })),
      );
    }
    try {
      const event = await emit(BotSettingsUpdated.create({ id, ...settings }), {
        streamId: `bot-settings:${id}`,
        expectedVersion: version,
      });
      this.#apply(event);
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

  async create(input: unknown, emit: Emit): Promise<DynamicBotInstance> {
    const { instance: settings } = this.#prepare(input);
    const instance = {
      ...settings,
      id: uuidv7(),
      avatar: settings.avatar ?? randomBotAvatar(),
    };
    const event = await emit(DynamicBotCreated.create(instance), {
      streamId: `dynamic-bot:${instance.id}`,
      expectedVersion: 0,
    });
    this.#apply(event);
    return { ...instance, version: 1 };
  }

  async update(
    id: string,
    input: unknown,
    emit: Emit,
  ): Promise<DynamicBotInstance> {
    const previous = this.instance(id);
    if (!previous) {
      throw new DynamicBotError(
        "unknown_dynamic_bot",
        `Dynamic bot "${id}" does not exist.`,
      );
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
      throw new DynamicBotError(
        "invalid_bot_config",
        "Bot IDs cannot be changed.",
      );
    }
    const { instance: prepared } = this.#prepare(settings);
    const instance = { ...prepared, id };
    instance.avatar ??= previous.avatar;
    try {
      const event = await emit(DynamicBotUpdated.create(instance), {
        streamId: `dynamic-bot:${id}`,
        expectedVersion: version,
      });
      this.#apply(event);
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

  preview(input: unknown): DynamicBotPreview {
    const { bot } = this.#prepare(input);
    try {
      return previewDynamicBot(bot);
    } catch (error) {
      throw new DynamicBotError(
        "bot_preview_failed",
        `Could not prepare command preview: ${reason(error)}`,
      );
    }
  }

  #prepare(input: unknown): { instance: DynamicBotSettings; bot: BotDef } {
    const parsed = CreateDynamicBot.schema.safeParse(input);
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
    const unknown = instance.plugins.find(
      (plugin) => !this.#pluginTools.has(plugin),
    );
    if (unknown !== undefined) {
      const names = [...this.#pluginTools.keys()];
      throw new DynamicBotError(
        "unknown_bot_plugin",
        names.length === 0
          ? `Unknown plugin "${unknown}". There are no plugins.`
          : `Unknown plugin "${unknown}". The plugins are: ${names.join(", ")}.`,
      );
    }
    const repeated = instance.plugins.find(
      (plugin, index) => instance.plugins.indexOf(plugin) !== index,
    );
    if (repeated !== undefined) {
      throw new DynamicBotError(
        "invalid_bot_config",
        `Plugin "${repeated}" is named twice.`,
      );
    }
    try {
      return {
        instance,
        bot: instantiateDynamicBot(
          template,
          "preview",
          instance.name,
          instance.config,
          {
            prompt: instance.prompt,
            pluginTools: this.#toolsOf(instance.plugins),
          },
        ),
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

  #toolsOf(plugins: readonly string[]): BotTool[] {
    return plugins.flatMap((plugin) => this.#pluginTools.get(plugin) ?? []);
  }

  #configuredPlugins(bot: {
    id: string;
    name: string;
    plugins?: readonly string[];
  }): string[] {
    return (bot.plugins ?? []).filter((plugin) => {
      if (this.#pluginTools.has(plugin)) {
        return true;
      }
      const key = JSON.stringify([bot.id, plugin]);
      if (!this.#missingPlugins.has(key)) {
        this.#missingPlugins.add(key);
        this.#warn(
          `Bot "${bot.name}" names plugin "${plugin}", which is not configured.`,
        );
      }
      return false;
    });
  }

  #duplicate(id: string): Error {
    return new Error(`Bot ID "${id}" is already in use.`);
  }

  #applySettings(
    event: Envelope<z.output<typeof BotSettingsUpdated.schema>>,
  ): void {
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
      return this.#warn(
        `Saved settings name bot "${id}", which is not configured.`,
      );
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
        instantiateDynamicBot(template, id, instance.name, instance.config, {
          prompt: instance.prompt,
          pluginTools: this.#toolsOf(this.#configuredPlugins(instance)),
        }),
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
  return Object.keys(bot.configurable).length > 0;
}

function configSchema(configurable: z.ZodRawShape) {
  return z.toJSONSchema(z.strictObject(configurable), {
    io: "input",
    unrepresentable: "any",
  });
}

function templateView(template: DynamicBotTemplateDef) {
  return {
    name: template.name,
    prompt: template.prompt,
    configurable: configSchema(template.configurable),
  };
}
