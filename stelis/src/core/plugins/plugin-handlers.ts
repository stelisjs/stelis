import type { PluginOptions } from "./plugin-options.js";
import type { PluginSettings } from "./plugin-settings.js";
import { reason } from "../../shared/reason.js";
import { PluginNotConfigured, UnknownFieldOptions } from "../runs/errors.js";
import { defineHandler, type QueryHandlerDef } from "../runs/reaction.js";
import { ListPlugins, ReadPluginOptions } from "../system/stelis-events.js";

export function pluginHandlers(
  settings: PluginSettings | undefined,
  options: PluginOptions | undefined,
  warn: (message: string) => void = () => {},
): QueryHandlerDef[] {
  return [
    defineHandler({
      trigger: ListPlugins,
      handler: async () => ({ plugins: (await settings?.list()) ?? [] }),
    }),
    defineHandler({
      trigger: ReadPluginOptions,
      handler: async ({ payload: { plugin, source } }) => {
        if (options === undefined) {
          throw new UnknownFieldOptions();
        }
        try {
          return await options.get(plugin, source);
        } catch (err) {
          if (err instanceof UnknownFieldOptions || err instanceof PluginNotConfigured) {
            throw err;
          }
          warn(`Plugin "${plugin}" could not list its "${source}" options: ${reason(err)}`);
          throw new Error(`Plugin "${plugin}" could not list its "${source}" options.`);
        }
      },
    }),
  ];
}
