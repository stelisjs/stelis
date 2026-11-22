import type { REST } from "@discordjs/rest";
import { PluginNotConfigured, projection } from "stelisjs";
import { SettingsChanged } from "./events.js";

export interface DiscordOptions {
  token?: string | (() => string | undefined);
}

export interface Routing {
  channelId?: string;
  bot?: string;
  replyChannelId?: string;
}

export const savedRouting = projection([SettingsChanged], {
  initial: (): Routing => ({}),
  reduce: (routing, event) => {
    if (!SettingsChanged.is(event)) {
      return routing;
    }
    const { channelId, bot, replyChannelId } = event.payload;
    return {
      ...(channelId ? { channelId } : {}),
      ...(bot ? { bot } : {}),
      ...(replyChannelId ? { replyChannelId } : {}),
    };
  },
});

export function discordToken(options: DiscordOptions): string | undefined {
  return typeof options.token === "function"
    ? options.token()
    : (options.token ?? process.env.DISCORD_BOT_TOKEN);
}

export function authenticate(rest: REST, options: DiscordOptions): void {
  const token = discordToken(options);
  if (!token?.trim()) {
    throw new PluginNotConfigured(
      "Set DISCORD_BOT_TOKEN before using the Discord plugin.",
    );
  }
  rest.setToken(token);
}
