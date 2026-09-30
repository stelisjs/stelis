import { createLogFold } from "../event-store/fold.js";
import { pluginTree, type StelisPlugin } from "./plugin.js";
import type { EventLog } from "../event-store/event-log.js";
import type { Fold } from "../tasks/workflow.js";
import { HttpError } from "../tasks/errors.js";

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldOptionsSource {
  plugin: string;
  source: string;
  label: string;
}

export interface PluginOptionsContext {
  fold: Fold;
}

export type PluginOptionsProvider = (context: PluginOptionsContext) => Promise<FieldOption[]>;

/** Read-only form lookups. Provider credentials stay on the server. */
export class PluginOptions {
  private readonly providers = new Map<string, Record<string, PluginOptionsProvider>>();
  private readonly fold: Fold;

  constructor(plugins: readonly StelisPlugin[], log: EventLog) {
    for (const plugin of pluginTree(plugins))
      if (plugin.fieldOptions) this.providers.set(plugin.name, plugin.fieldOptions);
    this.fold = createLogFold(log);
  }

  async get(pluginName: string, source: string): Promise<{ options: FieldOption[] }> {
    const providers = this.providers.get(pluginName);
    if (!providers || !Object.hasOwn(providers, source))
      throw new HttpError(404, "unknown_field_options", "This field has no lookup provider.");
    return { options: await providers[source]({ fold: this.fold }) };
  }
}
