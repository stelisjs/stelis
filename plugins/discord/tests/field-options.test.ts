import { afterEach, expect, test, vi } from "vite-plus/test";
import { createDiscordPlugin } from "../config.js";
import { resolveConfig } from "../../../stelis/src/core/config/config.js";
import { inspectInputSchema } from "../../../stelis/src/core/runs/schema-inspection.js";
import { testGetState, testLog } from "stelisjs/testing";
import { SettingsChanged } from "../events.js";
import type { PluginOptionsContext } from "stelisjs";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const context: PluginOptionsContext = { getState: testGetState([]) };
const channel = (id: string, name: string, type = 0, parent_id?: string) => ({
  id,
  name,
  type,
  parent_id,
});

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/api/v10/users/@me/guilds") {
      return Response.json([
        { id: "1", name: "Alpha" },
        { id: "2", name: "Beta" },
        { id: "3", name: "Empty" },
      ]);
    }
    if (parsed.pathname === "/api/v10/guilds/1/channels") {
      return Response.json([
        channel("90", "Community", 4),
        channel("10", "general"),
        channel("11", "news", 5, "90"),
        channel("12", "voice", 2),
        channel("13", "forum", 15),
      ]);
    }
    if (parsed.pathname === "/api/v10/guilds/2/channels") {
      return Response.json([channel("20", "help")]);
    }
    if (parsed.pathname.endsWith("/channels")) {
      return Response.json([]);
    }
    throw new Error(`Unexpected request ${parsed.pathname}`);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, plugin: createDiscordPlugin({ token: "option-token" }) };
}

test("lists text and announcement channels across every server, labelled and sorted", async () => {
  const { fetch, plugin } = setup();
  const saved = testLog()(SettingsChanged.create({ token: "saved-token" }));
  const options = await plugin.fieldOptions.channels({
    getState: testGetState([saved]),
  });
  expect(options).toEqual([
    { value: "10", label: "Alpha / #general" },
    { value: "11", label: "Alpha / Community / #news" },
    { value: "20", label: "Beta / #help" },
  ]);
  expect(fetch.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bot saved-token" } });
});

test("asks for the bot token before requesting anything from Discord", async () => {
  const { fetch } = setup();
  vi.stubEnv("DISCORD_BOT_TOKEN", "");
  const plugin = createDiscordPlugin();
  await expect(plugin.fieldOptions.channels(context)).rejects.toMatchObject({
    name: "PluginNotConfigured",
  });
  expect(fetch).not.toHaveBeenCalled();
});

test("config loading preserves the provider and channel fields point at it", () => {
  const { plugin } = setup();
  const loaded = resolveConfig(
    { db: "postgres://localhost/test", events: {}, plugins: [plugin] },
    "test/config.ts",
  );
  expect(loaded.config.plugins[0].fieldOptions?.channels).toBe(plugin.fieldOptions.channels);
  for (const definition of [
    plugin.events.MessageReceived,
    plugin.events.MissedMessagesReceived,
    plugin.events.MessageImportFailed,
    plugin.commands.SendMessage,
    plugin.commands.FetchMessages,
  ]) {
    expect(inspectInputSchema(definition.schema).schema).toMatchObject({
      properties: {
        channelId: {
          "x-stelis-options": { plugin: "discord", source: "channels", label: "Channel" },
        },
      },
    });
  }
});
