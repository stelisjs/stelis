import { z } from "zod";
import { uuidv7 } from "uuidv7";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import { BotCreated, BotUpdated } from "../../system/events/stelis-events.js";
import { CreateBot, UpdateBot } from "../../system/commands/stelis-commands.js";
import {
  defaultBotAvatar,
  randomBotAvatar,
} from "../definitions/bot-avatars.js";
import type { BotDef, BotTool } from "../definitions/bot.js";
import {
  instantiateBot,
  type BotTemplateDef,
} from "../definitions/bot-template.js";
import { previewBot, type BotPreview } from "./bot-preview.js";
import { reason } from "../../../shared/reason.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import { BotError } from "../errors/bot-errors.js";
import type { BotTriggerSpec } from "../definitions/bot-trigger.js";
import type { BotTriggerCatalogue } from "../../config/definitions/plugin.js";
import type { AgentsConfig } from "../../config/definitions/agents.js";

type BotSettings = z.output<typeof CreateBot.schema>;
export type BotInstance = BotSettings & {
  id: string;
  version: number;
};

/** A template as the chat's form reads it. `folder` is absent for a template without an agent or with its own `folder`, and `"required"` when nothing else gives its bots a place to work. */
export interface BotTemplateView {
  name: string;
  prompt?: string;
  configurable: ReturnType<typeof configSchema>;
  folder?: "optional" | "required";
}

interface BotRecord {
  settings: Omit<BotSettings, "plugins"> & { id: string; plugins?: string[] };
  position: number;
  version: number;
}

const BOT_EVENTS = [BotCreated, BotUpdated];
const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;

export class BotRegistry {
  readonly #bots = new Map<string, BotDef>();
  readonly #templates = new Map<string, BotTemplateDef>();
  readonly #templateViews: readonly BotTemplateView[];
  readonly #records = new Map<string, BotRecord>();
  readonly #pluginTools: ReadonlyMap<string, readonly BotTool[]>;
  readonly #missingPlugins = new Set<string>();
  readonly #triggers: BotTriggerCatalogue;
  readonly #agents: AgentsConfig;
  readonly #directoryExists: (path: string) => boolean;
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    templates: readonly BotTemplateDef[];
    pluginTools?: ReadonlyMap<string, readonly BotTool[]>;
    botTriggers?: BotTriggerCatalogue;
    /** The config's `agents`. */
    agents?: AgentsConfig;
    /** Without it, every folder is taken to exist. */
    directoryExists?: (path: string) => boolean;
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#pluginTools = options.pluginTools ?? new Map();
    this.#triggers = options.botTriggers ?? { app: [], plugins: new Map() };
    this.#agents = options.agents ?? {};
    this.#directoryExists = options.directoryExists ?? (() => true);
    this.#warn = options.warn ?? (() => {});
    for (const template of options.templates) {
      this.#templates.set(template.name, template);
    }
    this.#templateViews = options.templates.map((template) =>
      this.#templateView(template),
    );
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("BotRegistry is already started.");
    }
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (!BOT_EVENTS.some((type) => type.is(event))) {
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
        types: BOT_EVENTS.map((type) => type.name),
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

  /** The bot, with `config` in place of its own settings of the same names. Throws when its template refuses them. */
  get(
    id: string,
    config?: Readonly<Record<string, unknown>>,
  ): BotDef | undefined {
    const bot = this.#bots.get(id);
    const settings = this.#records.get(id)?.settings;
    if (bot === undefined || config === undefined || settings === undefined) {
      return bot;
    }
    return this.#instantiate({
      ...settings,
      config: { ...settings.config, ...(config as BotSettings["config"]) },
    });
  }

  knows(id: string): boolean {
    return this.#records.has(id);
  }

  all(): BotDef[] {
    return [...this.#bots.values()];
  }

  instance(id: string): BotInstance | undefined {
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

  templates(): readonly BotTemplateView[] {
    return this.#templateViews;
  }

  /** The events the bot may set a trigger on; `undefined` for a bot the log does not hold. */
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

  template(name: string): BotTemplateDef | undefined {
    return this.#templates.get(name);
  }

  async create(
    input: unknown,
    { emit, getState }: { emit: Emit; getState: GetState },
  ): Promise<BotInstance> {
    const { instance: settings, bot, template } = this.#prepare(input);
    const id = uuidv7();
    const folder =
      settings.folder ??
      (await this.#templateFolder(template, {
        id,
        name: settings.name,
        config: bot.config,
        getState,
      }));
    this.#placed(template, folder);
    const instance = {
      ...settings,
      ...(folder === undefined ? {} : { folder }),
      id,
      avatar: settings.avatar ?? randomBotAvatar(),
    };
    const event = await emit(BotCreated.create(instance), {
      expectedVersion: 0,
    });
    this.#apply(event);
    return { ...instance, version: 1 };
  }

  async update(id: string, input: unknown, emit: Emit): Promise<BotInstance> {
    const previous = this.instance(id);
    if (!previous) {
      throw new BotError("unknown_bot", `Bot "${id}" does not exist.`);
    }
    const parsed = UpdateBot.schema.safeParse(input);
    if (!parsed.success) {
      throw new BotError(
        "invalid_bot_config",
        "Bot updates require the saved version and valid settings.",
        parsed.error.issues,
      );
    }
    const { version, id: suppliedId, ...settings } = parsed.data;
    if (suppliedId !== id) {
      throw new BotError("invalid_bot_config", "Bot IDs cannot be changed.");
    }
    const { instance: prepared, template } = this.#prepare(settings);
    this.#placed(template, prepared.folder);
    const instance = { ...prepared, id };
    instance.avatar ??= previous.avatar;
    try {
      const event = await emit(BotUpdated.create(instance), {
        expectedVersion: version,
      });
      this.#apply(event);
      return { ...instance, version: version + 1 };
    } catch (error) {
      if (error instanceof ConcurrencyError) {
        throw new BotError(
          "bot_update_conflict",
          "Bot settings changed. Reopen the editor and try again.",
        );
      }
      throw error;
    }
  }

  preview(input: unknown): BotPreview {
    const { bot } = this.#prepare(input);
    try {
      return previewBot(bot);
    } catch (error) {
      throw new BotError(
        "bot_preview_failed",
        `Could not prepare command preview: ${reason(error)}`,
      );
    }
  }

  async #templateFolder(
    template: BotTemplateDef,
    bot: {
      id: string;
      name: string;
      config: BotDef["config"];
      getState: GetState;
    },
  ): Promise<string | undefined> {
    if (template.folder === undefined) {
      return undefined;
    }
    const { getState, ...made } = bot;
    try {
      const folder = await template.folder(made, { getState });
      return folder === undefined ? undefined : this.#checkFolder(folder);
    } catch (error) {
      if (error instanceof BotError) {
        throw error;
      }
      throw folderRefused(
        `Template "${template.name}" could not make the bot's folder: ${reason(error)}`,
      );
    }
  }

  #placed(template: BotTemplateDef, folder: string | undefined): void {
    if (folder !== undefined) {
      this.#checkFolder(folder);
      return;
    }
    if (
      template.agent !== undefined &&
      this.#agents[template.agent]?.cwd === undefined
    ) {
      throw folderRefused(
        `Choose a folder for the bot to work in: agents.${template.agent} in the config has no cwd.`,
      );
    }
  }

  #checkFolder(folder: string): string {
    if (!ABSOLUTE_PATH.test(folder)) {
      throw folderRefused(
        `"${folder}" is not an absolute path. Write the whole path of the folder, such as /Users/me/notes.`,
      );
    }
    if (!this.#directoryExists(folder)) {
      throw folderRefused(`There is no folder at "${folder}".`);
    }
    return folder;
  }

  #templateView(template: BotTemplateDef): BotTemplateView {
    const { agent } = template;
    return {
      name: template.name,
      ...(template.prompt === undefined ? {} : { prompt: template.prompt }),
      configurable: configSchema(template.configurable),
      ...(agent === undefined || template.folder !== undefined
        ? {}
        : {
            folder:
              this.#agents[agent]?.cwd === undefined ? "required" : "optional",
          }),
    };
  }

  #prepare(input: unknown): {
    instance: BotSettings;
    bot: BotDef;
    template: BotTemplateDef;
  } {
    const parsed = CreateBot.schema.safeParse(input);
    if (!parsed.success) {
      throw new BotError(
        "invalid_bot_config",
        "Invalid bot input.",
        parsed.error.issues,
      );
    }
    const instance = parsed.data;
    const template = this.#templates.get(instance.template);
    if (!template) {
      throw new BotError(
        "unknown_bot_template",
        `Unknown bot template "${instance.template}".`,
      );
    }
    const unknown = instance.plugins.find(
      (plugin) => !this.#pluginTools.has(plugin),
    );
    if (unknown !== undefined) {
      const names = [...this.#pluginTools.keys()];
      throw new BotError(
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
      throw new BotError(
        "invalid_bot_config",
        `Plugin "${repeated}" is named twice.`,
      );
    }
    try {
      return {
        instance,
        template,
        bot: instantiateBot(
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
      throw new BotError(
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

  #instantiate(instance: BotRecord["settings"]): BotDef {
    const { id, name, config, prompt, folder } = instance;
    const template = this.#templates.get(instance.template);
    if (!template) {
      throw new Error(`Template "${instance.template}" is not configured.`);
    }
    return instantiateBot(template, id, name, config, {
      prompt,
      pluginTools: this.#toolsOf(this.#configuredPlugins(instance)),
      ...(folder === undefined ? {} : { folder }),
    });
  }

  #apply(event: Envelope): void {
    if (!BotCreated.is(event) && !BotUpdated.is(event)) {
      return;
    }
    const instance = event.payload;
    const { id } = instance;
    const previous = this.#records.get(id);
    if ((previous?.position ?? -1) >= event.position) {
      return;
    }
    this.#records.set(id, {
      settings: instance,
      position: event.position,
      version: event.version ?? (previous?.version ?? 0) + 1,
    });
    try {
      this.#bots.set(id, this.#instantiate(instance));
    } catch (error) {
      this.#bots.delete(id);
      this.#warn(`Bot "${id}" is unavailable: ${reason(error)}`);
    }
  }
}

function folderRefused(message: string): BotError {
  return new BotError("invalid_bot_folder", message, [
    { path: ["folder"], message },
  ]);
}

function configSchema(configurable: z.ZodRawShape) {
  return z.toJSONSchema(z.strictObject(configurable), {
    io: "input",
    unrepresentable: "any",
  });
}
