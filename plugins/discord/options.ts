import type { REST } from "@discordjs/rest";
import { HttpError, type HandlerContext } from "stelisjs";
import { SettingsChanged } from "./events.js";

export interface DiscordOptions {
  token?: string | (() => string | undefined);
}

export async function discordToken(
  options: DiscordOptions,
  fold: HandlerContext["fold"],
): Promise<string | undefined> {
  const saved = await fold<string | undefined>(
    (token, event) => (SettingsChanged.is(event) ? event.payload.token : token),
    undefined,
    { types: [SettingsChanged] },
  );
  if (saved !== undefined) return saved;
  return typeof options.token === "function"
    ? options.token()
    : (options.token ?? process.env.DISCORD_BOT_TOKEN);
}

export async function authenticate(
  rest: REST,
  options: DiscordOptions,
  fold: HandlerContext["fold"],
): Promise<void> {
  const token = await discordToken(options, fold);
  if (!token?.trim())
    throw new HttpError(
      400,
      "discord_not_configured",
      "Set the bot token in Settings > Plugins > discord or set DISCORD_BOT_TOKEN before using the Discord plugin.",
    );
  rest.setToken(token);
}
