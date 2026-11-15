import { createLogGetState } from "../events/get-state.js";
import { pluginTree, type StelisPlugin } from "../config/plugin.js";
import type { EventLog } from "../events/event-log.js";
import type { GetState } from "../runs/reaction.js";
import { UnknownFieldOptions } from "../runs/errors.js";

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
  getState: GetState;
}

export type PluginOptionsProvider = (context: PluginOptionsContext) => Promise<FieldOption[]>;

export class PluginOptions {
  private readonly providers = new Map<string, Record<string, PluginOptionsProvider>>();
  private readonly getState: GetState;

  constructor(
    plugins: readonly StelisPlugin[],
    log: EventLog,
    builtIn?: Record<string, PluginOptionsProvider>,
  ) {
    if (builtIn) {
      this.providers.set("stelis", builtIn);
    }
    for (const plugin of pluginTree(plugins)) {
      if (plugin.fieldOptions) {
        this.providers.set(plugin.name, plugin.fieldOptions);
      }
    }
    this.getState = createLogGetState(log);
  }

  async get(pluginName: string, source: string): Promise<{ options: FieldOption[] }> {
    const providers = this.providers.get(pluginName);
    if (!providers || !Object.hasOwn(providers, source)) {
      throw new UnknownFieldOptions();
    }
    return { options: await providers[source]({ getState: this.getState }) };
  }
}
