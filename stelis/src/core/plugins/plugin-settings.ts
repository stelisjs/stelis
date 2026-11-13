import { z } from "zod";
import { pluginTree, type StelisPlugin } from "../config/plugin.js";
import type { EventLog } from "../events/event-log.js";
import { namesStoredSecret } from "../events/secret-ref.js";
import { PluginSettingsRefused, UnknownPlugin } from "../runs/errors.js";
import { inspectInputSchema, type JsonSchema } from "../runs/schema-inspection.js";

const settingsBody = z.object({ values: z.record(z.string(), z.unknown()) }).strict();

export class PluginSettings {
  private readonly plugins = new Map<string, StelisPlugin>();
  private readonly schemas = new Map<string, JsonSchema>();
  private readonly log: EventLog;
  private lastSave: Promise<unknown> = Promise.resolve();

  constructor(plugins: readonly StelisPlugin[], log: EventLog) {
    this.log = log;
    for (const plugin of pluginTree(plugins)) {
      this.plugins.set(plugin.name, plugin);
      if (plugin.userSettings) {
        this.schemas.set(plugin.name, inspectInputSchema(plugin.userSettings.schema).schema);
      }
    }
  }

  async list() {
    return Promise.all([...this.plugins.keys()].map((name) => this.get(name)));
  }

  async get(name: string) {
    const plugin = this.find(name);
    const schema = this.schemas.get(name);
    const properties = (schema?.properties ?? {}) as Record<string, JsonSchema>;
    const secrets = Object.keys(properties).filter((key) => containsSecret(properties[key]));
    let values: Record<string, unknown> = {};
    let saved = false;
    const secretSavedAt = new Map<string, string>();
    if (plugin.userSettings) {
      for await (const event of this.log.read({ types: [plugin.userSettings.name] })) {
        const payload = event.payload as Record<string, unknown>;
        for (const key of secrets) {
          if (!Object.hasOwn(payload, key)) {
            secretSavedAt.delete(key);
          } else if (!deepEqual(payload[key], values[key])) {
            secretSavedAt.set(key, event.timestamp.toISOString());
          }
        }
        values = payload;
        saved = true;
      }
    }
    return {
      name,
      description: plugin.description,
      icon: plugin.icon,
      schema: schema ? publicSchema(schema) : null,
      values: Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => Object.hasOwn(properties, key) && !secrets.includes(key),
        ),
      ),
      savedSecrets: Object.fromEntries(secretSavedAt),
      configured: saved || (plugin.userSettings?.schema.safeParse({}).success ?? true),
    };
  }

  save(name: string, body: unknown) {
    const result = this.lastSave.then(() => this.append(name, body));
    this.lastSave = result.catch(() => {});
    return result;
  }

  private async append(name: string, body: unknown) {
    const plugin = this.find(name);
    if (!plugin.userSettings) {
      throw new PluginSettingsRefused("no_plugin_settings", "This plugin has no settings.");
    }
    const input = settingsBody.safeParse(body);
    if (!input.success) {
      throw new PluginSettingsRefused("invalid_plugin_settings", "Expected { values: { ... } }.");
    }
    const properties = (this.schemas.get(name)?.properties ?? {}) as Record<string, JsonSchema>;
    if (namesStoredSecret(plugin.userSettings.schema, input.data.values)) {
      throw new PluginSettingsRefused(
        "secret_ref_refused",
        "A secret setting takes the value itself, or blank to keep the saved one.",
      );
    }
    const previous = await this.log.readLast(plugin.userSettings.name);
    const retainedSecrets = Object.fromEntries(
      Object.entries((previous?.payload ?? {}) as Record<string, unknown>).filter(
        ([key]) => properties[key] && containsSecret(properties[key]),
      ),
    );
    const values = { ...retainedSecrets, ...input.data.values };
    const parsed = await this.log.parsePayload(plugin.userSettings.schema, values);
    if (!parsed.success) {
      throw new PluginSettingsRefused(
        "invalid_plugin_settings",
        "Check the highlighted settings.",
        parsed.error.issues.map(({ path }) => ({ path, message: "Enter a valid value." })),
      );
    }
    await this.log.append(
      { type: plugin.userSettings.name, payload: values },
      { origin: "ui:plugin-settings" },
    );
    return this.get(name);
  }

  private find(name: string) {
    const plugin = this.plugins.get(name);
    if (!plugin) {
      throw new UnknownPlugin(name);
    }
    return plugin;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
  );
}

function containsSecret(schema: JsonSchema): boolean {
  return (
    schema.writeOnly === true ||
    schema.format === "password" ||
    Object.values(schema).some(
      (value) => value !== null && typeof value === "object" && containsSecret(value as JsonSchema),
    )
  );
}

function publicSchema(schema: JsonSchema): JsonSchema {
  const secret = containsSecret(schema);
  return Object.fromEntries(
    Object.entries(schema).flatMap(([key, value]) => {
      if (secret && ["default", "examples", "const", "enum"].includes(key)) {
        return [];
      }
      if (Array.isArray(value)) {
        return [
          [
            key,
            value.map((entry) =>
              entry !== null && typeof entry === "object" ? publicSchema(entry) : entry,
            ),
          ],
        ];
      }
      if (value !== null && typeof value === "object") {
        return [[key, publicSchema(value as JsonSchema)]];
      }
      return [[key, value]];
    }),
  );
}
