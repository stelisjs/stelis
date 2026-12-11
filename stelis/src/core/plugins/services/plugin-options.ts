import {
  pluginTree,
  type StelisPlugin,
} from "../../config/definitions/plugin.js";
import type { GetState } from "../../runs/definitions/reaction.js";
import { UnknownFieldOptions } from "../errors/plugin-errors.js";

export interface FieldOption {
  value: string;
  label: string;
  description?: string;
}

export interface FieldOptionsSource {
  /** The plugin whose `fieldOptions` has the source; without it, the app's own. */
  plugin?: string;
  source: string;
  label: string;
}

export interface PluginOptionsContext {
  getState: GetState;
}

export type PluginOptionsProvider = (
  context: PluginOptionsContext,
) => Promise<FieldOption[]>;

export class PluginOptions {
  private readonly providers = new Map<
    string | undefined,
    Record<string, PluginOptionsProvider>
  >();
  private readonly getState: GetState;

  constructor(
    plugins: readonly StelisPlugin[],
    getState: GetState,
    builtIn?: Record<string, PluginOptionsProvider>,
    app?: Record<string, PluginOptionsProvider>,
  ) {
    if (builtIn) {
      this.providers.set("stelis", builtIn);
    }
    if (app) {
      this.providers.set(undefined, app);
    }
    for (const plugin of pluginTree(plugins)) {
      if (plugin.fieldOptions) {
        this.providers.set(plugin.name, plugin.fieldOptions);
      }
    }
    this.getState = getState;
  }

  async get(
    pluginName: string | undefined,
    source: string,
  ): Promise<{ options: FieldOption[] }> {
    const providers = this.providers.get(pluginName);
    if (!providers || !Object.hasOwn(providers, source)) {
      throw new UnknownFieldOptions();
    }
    return { options: await providers[source]({ getState: this.getState }) };
  }
}
