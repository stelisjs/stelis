import type { REST } from "@discordjs/rest";
import { PluginNotConfigured } from "stelisjs";

export interface DiscordOptions {
  token?: string | (() => string | undefined);
}

export function discordToken(options: DiscordOptions): string | undefined {
  return typeof options.token === "function"
    ? options.token()
    : (options.token ?? process.env.DISCORD_BOT_TOKEN);
}

export function authenticate(rest: REST, options: DiscordOptions): void {
  const token = discordToken(options);
  if (!token?.trim()) {
    throw new PluginNotConfigured("Set DISCORD_BOT_TOKEN before using the Discord plugin.");
  }
  rest.setToken(token);
}
