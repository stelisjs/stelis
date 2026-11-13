import type { REST } from "@discordjs/rest";
import { PluginNotConfigured, projection, type HandlerContext } from "stelisjs";
import { SettingsChanged } from "./events.js";

export interface DiscordOptions {
  token?: string | (() => string | undefined);
}

const savedToken = projection([SettingsChanged], {
  initial: (): string | undefined => undefined,
  reduce: (token, event) => (SettingsChanged.is(event) ? event.payload.token : token),
});

export async function discordToken(
  options: DiscordOptions,
  getState: HandlerContext["getState"],
): Promise<string | undefined> {
  const saved = await getState(savedToken);
  if (saved !== undefined) {
    return saved;
  }
  return typeof options.token === "function"
    ? options.token()
    : (options.token ?? process.env.DISCORD_BOT_TOKEN);
}

export async function authenticate(
  rest: REST,
  options: DiscordOptions,
  getState: HandlerContext["getState"],
): Promise<void> {
  const token = await discordToken(options, getState);
  if (!token?.trim()) {
    throw new PluginNotConfigured(
      "Set the bot token in Settings > Plugins > discord or set DISCORD_BOT_TOKEN before using the Discord plugin.",
    );
  }
  rest.setToken(token);
}
