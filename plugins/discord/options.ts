import type { REST } from "@discordjs/rest";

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
  if (!token?.trim()) throw new Error("Set DISCORD_BOT_TOKEN before using the Discord plugin.");
  rest.setToken(token);
}
