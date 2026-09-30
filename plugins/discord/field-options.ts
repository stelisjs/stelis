import { ChannelType, type API } from "@discordjs/core";
import type { PluginOptionsProvider } from "stelisjs";
import { authenticate, type DiscordOptions } from "./options.js";

// channels returns a list of channels for the current user in the format
// [{ value: "123456789012345678", label: "My Server / Ops / #alerts" }, ...]

export function createFieldOptions(
  api: API,
  options: DiscordOptions,
): Record<string, PluginOptionsProvider> {
  return {
    channels: async ({ fold }) => {
      await authenticate(api.rest, options, fold);
      const perGuild = await Promise.all(
        (await api.users.getGuilds({ limit: 200 })).map(async (guild) => {
          const channels = await api.guilds.getChannels(guild.id);
          const categories = new Map(
            channels
              .filter((channel) => channel.type === ChannelType.GuildCategory)
              .map((channel) => [channel.id, channel.name]),
          );
          return channels
            .filter(
              (channel) =>
                channel.type === ChannelType.GuildText ||
                channel.type === ChannelType.GuildAnnouncement,
            )
            .map((channel) => ({
              value: channel.id,
              label: [guild.name, categories.get(channel.parent_id ?? ""), `#${channel.name}`]
                .filter(Boolean)
                .join(" / "),
            }));
        }),
      );
      return perGuild.flat().sort((a, b) => a.label.localeCompare(b.label));
    },
  };
}
