import { z } from "zod";
import { pluginTree, type StelisPlugin } from "./plugin.js";
import type { EventLog } from "../event-store/event-log.js";
import { namesStoredSecret } from "../event-store/secret-ref.js";
import { HttpError } from "../tasks/errors.js";
import { inspectInputSchema, type JsonSchema } from "../tasks/schema-inspection.js";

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
      if (plugin.userSettings)
        this.schemas.set(plugin.name, inspectInputSchema(plugin.userSettings.schema).schema);
    }
  }

  async list() {
    return Promise.all([...this.plugins.keys()].map((name) => this.get(name)));
  }

  async get(name: string) {
    const plugin = this.find(name);
    const saved = plugin.userSettings
      ? await this.log.readLast(plugin.userSettings.name)
      : undefined;
    const values = (saved?.payload ?? {}) as Record<string, unknown>;
    const schema = this.schemas.get(name);
    const properties = (schema?.properties ?? {}) as Record<string, JsonSchema>;
    const secrets = Object.keys(properties).filter((key) => containsSecret(properties[key]));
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
      savedSecrets: secrets.filter((key) => Object.hasOwn(values, key)),
      configured:
        saved !== undefined || (plugin.userSettings?.schema.safeParse({}).success ?? true),
    };
  }

  save(name: string, body: unknown) {
    const result = this.lastSave.then(() => this.append(name, body));
    this.lastSave = result.catch(() => {});
    return result;
  }

  private async append(name: string, body: unknown) {
    const plugin = this.find(name);
    if (!plugin.userSettings)
      throw new HttpError(400, "no_plugin_settings", "This plugin has no settings.");
    const input = settingsBody.safeParse(body);
    if (!input.success)
      throw new HttpError(400, "invalid_plugin_settings", "Expected { values: { ... } }.");
    const properties = (this.schemas.get(name)?.properties ?? {}) as Record<string, JsonSchema>;
    if (namesStoredSecret(plugin.userSettings.schema, input.data.values)) {
      throw new HttpError(
        400,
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
      throw new HttpError(
        400,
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
    if (!plugin) throw new HttpError(404, "unknown_plugin", `Unknown plugin "${name}".`);
    return plugin;
  }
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
      if (secret && ["default", "examples", "const", "enum"].includes(key)) return [];
      if (Array.isArray(value))
        return [
          [
            key,
            value.map((entry) =>
              entry !== null && typeof entry === "object" ? publicSchema(entry) : entry,
            ),
          ],
        ];
      if (value !== null && typeof value === "object")
        return [[key, publicSchema(value as JsonSchema)]];
      return [[key, value]];
    }),
  );
}
