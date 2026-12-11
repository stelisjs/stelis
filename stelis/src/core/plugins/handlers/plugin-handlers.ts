import type { PluginOptions } from "../services/plugin-options.js";
import type { PluginSettings } from "../services/plugin-settings.js";
import { reason } from "../../../shared/reason.js";
import {
  PluginNotConfigured,
  UnknownFieldOptions,
} from "../errors/plugin-errors.js";
import {
  defineHandler,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  ListPlugins,
  ReadPluginOptions,
} from "../../system/commands/stelis-commands.js";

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
          if (
            err instanceof UnknownFieldOptions ||
            err instanceof PluginNotConfigured
          ) {
            throw err;
          }
          const owner = plugin === undefined ? "The app" : `Plugin "${plugin}"`;
          warn(
            `${owner} could not list its "${source}" options: ${reason(err)}`,
          );
          throw new Error(`${owner} could not list its "${source}" options.`);
        }
      },
    }),
  ];
}
