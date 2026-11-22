// @vitest-environment happy-dom

import { chatRoot, dispatchChat } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  type as typeInput,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const button = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) =>
      (node.getAttribute("aria-label") ?? node.textContent)?.trim() === text,
  ) ?? null;
const form = () =>
  chatRoot().querySelector('form[aria-label="Plugin settings"]');
const input = (name: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(name),
  );
  return label ? chatRoot().getElementById(label.htmlFor) : null;
};
const demo = {
  name: "demo",
  setupGuide: {
    title: "How to get a token?",
    steps: [
      "Open the [developer portal](https://discord.com/developers/applications).",
      "Start the app with `TOKEN=<token> pnpm start`",
    ],
  },
  configured: false,
  values: {} as Record<string, unknown>,
  schema: {
    type: "object",
    required: ["token"],
    properties: {
      token: {
        type: "string",
        title: "Bot token",
        minLength: 1,
        writeOnly: true,
        description:
          "Token from the Bot page in the [Discord developer portal](https://discord.com/developers/applications)",
      },
      count: { type: "integer", default: 3, minimum: 1 },
      enabled: { type: "boolean", default: true },
      mode: { type: "string", enum: ["one", "two"], default: "one" },
      nested: { type: "object", default: { suffix: "!" } },
    },
  },
};
const settingsNav = () =>
  chatRoot().querySelector(
    '.stelis-chat-navigation button[aria-label^="Settings"]',
  );
async function openPlugins() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bots={[]} />
    </StelisProvider>,
  );
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await click(settingsNav());
}

test("opens plugin settings from the launcher, renders typed defaults, and saves", async () => {
  const writes: unknown[] = [];
  let current = structuredClone(demo);
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/api/plugins/demo/settings")) {
      const { values } = JSON.parse(String(options?.body));
      writes.push(values);
      current = { ...current, configured: true, values };
      return json(current);
    }
    if (url.includes("/api/queries/stelis.ListPlugins?")) {
      return json({ plugins: [current] });
    }
    return json({ bots: [], chats: [], sessions: [] });
  });
  vi.stubGlobal("fetch", fetch);
  await openPlugins();
  const settingsBadge = () =>
    settingsNav()?.querySelector(".stelis-chat-attention");
  expect(settingsBadge()).not.toBeNull();
  expect(settingsNav()?.getAttribute("aria-label")).toBe(
    "Settings, 1 needing configuration",
  );
  await click(chatRoot().querySelector(".stelis-chat-plugin-row"));
  const guide = chatRoot().querySelector("details.stelis-chat-plugin-guide");
  expect(guide?.querySelector("summary")?.textContent).toBe(
    "How to get a token?",
  );
  expect(
    [...guide!.querySelectorAll("li")].map((step) => step.textContent),
  ).toEqual([
    "Open the developer portal.",
    "Start the app with TOKEN=<token> pnpm start",
  ]);
  expect(guide?.querySelector("a")?.getAttribute("href")).toBe(
    "https://discord.com/developers/applications",
  );
  expect(guide?.querySelector("code")?.textContent).toBe(
    "TOKEN=<token> pnpm start",
  );
  expect(input("Bot token")?.getAttribute("type")).toBe("password");
  const help = chatRoot().getElementById(
    input("Bot token")!.getAttribute("aria-describedby")!,
  );
  expect(help?.textContent).toBe(
    "Token from the Bot page in the Discord developer portal",
  );
  expect(help?.querySelector("a")?.getAttribute("href")).toBe(
    "https://discord.com/developers/applications",
  );
  expect((input("Count") as HTMLInputElement).value).toBe("3");
  expect((input("Enabled") as HTMLInputElement).checked).toBe(true);
  expect(chatRoot().querySelector("textarea")?.value).toContain('"suffix"');
  await typeInput(input("Bot token"), "secret-token");
  await typeInput(input("Count"), "5");
  await click(input("Enabled"));
  await submit(form());
  expect(writes).toEqual([
    {
      token: "secret-token",
      count: 5,
      enabled: false,
      mode: "one",
      nested: { suffix: "!" },
    },
  ]);
  expect((input("Bot token") as HTMLInputElement).value).toBe("secret-token");
  expect((input("Bot token") as HTMLInputElement).required).toBe(true);
  expect(chatRoot().textContent).toContain("Settings saved.");
  expect(settingsBadge()).toBeNull();
  expect(settingsNav()?.getAttribute("aria-label")).toBe("Settings");
  const footer = form()!.querySelector("footer")!;
  expect(footer.parentElement!.className).toBe("stelis-chat-plugin-form");
  expect(footer.previousElementSibling!.className).toBe(
    "stelis-chat-plugin-scroll",
  );
  expect(footer.querySelector('[role="status"]')?.textContent).toBe(
    "Settings saved.",
  );
  expect(footer.querySelector('button[type="submit"]')?.textContent).toBe(
    "Save settings",
  );
  await typeInput(input("Count"), "6");
  await submit(form());
  expect(writes[1]).toEqual({
    token: "secret-token",
    count: 6,
    enabled: false,
    mode: "one",
    nested: { suffix: "!" },
  });
  await click(button("Back"));
  expect(form()).toBeNull();
  await click(chatRoot().querySelector(".stelis-chat-plugin-row"));
  expect((input("Count") as HTMLInputElement).value).toBe("6");
});

test("stelis.ShowChat opens a plugin's settings, and Back returns to the plugin list", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ plugins: [demo], bots: [], sessions: [] })),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bots={[]} />
    </StelisProvider>,
  );
  await dispatchChat("stelis.ShowChat", { screen: "settings", plugin: "demo" });
  await settle();
  expect(
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Plugins › demo");
  expect(input("Bot token")).not.toBeNull();
  await click(button("Back"));
  expect(form()).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-plugin-row")).not.toBeNull();
});

test("shows field validation without discarding the draft and recovers on retry", async () => {
  let fail = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/settings")) {
        return fail
          ? json(
              {
                error: {
                  code: "invalid_plugin_settings",
                  message: "Check the highlighted settings.",
                  details: [
                    { path: ["token"], message: "Enter a valid value." },
                  ],
                },
              },
              400,
            )
          : json({
              ...demo,
              configured: true,
              values: { token: "draft-token" },
            });
      }
      return json({ plugins: [demo], bots: [], sessions: [] });
    }),
  );
  await openPlugins();
  await click(chatRoot().querySelector(".stelis-chat-plugin-row"));
  await typeInput(input("Bot token"), "draft-token");
  await submit(form());
  expect(input("Bot token")?.getAttribute("aria-invalid")).toBe("true");
  expect((input("Bot token") as HTMLInputElement).value).toBe("draft-token");
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Check the highlighted settings.",
  );
  fail = false;
  await submit(form());
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(chatRoot().textContent).toContain("Settings saved.");
});

test("offers retry after a load failure, and handles plugins without settings and an empty list", async () => {
  let plugins: unknown[] = [
    {
      name: "plain",
      schema: null,
      configured: true,
      values: {},
    },
  ];
  let fail = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/api/queries/stelis.ListPlugins?")) {
        if (fail) {
          throw new Error("Connection failed");
        }
        return json({ plugins });
      }
      return json({ bots: [], sessions: [] });
    }),
  );
  await openPlugins();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Connection failed",
  );
  fail = false;
  await click(button("Retry"));
  await click(chatRoot().querySelector(".stelis-chat-plugin-row"));
  expect(chatRoot().textContent).toContain("This plugin has no settings.");
  await click(button("Back"));
  plugins = [];
  await click(button("close chat"));
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await click(settingsNav());
  expect(chatRoot().textContent).toContain("No plugins are installed.");
});

test("lists plugins directly in settings without search and opens the selected plugin", async () => {
  const plugins = [
    {
      ...demo,
      name: "discord",
      description: "Send and receive Discord messages",
      icon: "https://example.com/discord.svg",
    },
    {
      ...demo,
      name: "calendar",
      description: "Plan meetings and events",
      configured: true,
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ plugins, bots: [], sessions: [] })),
  );
  await openPlugins();
  const rows = () => [
    ...chatRoot().querySelectorAll(".stelis-chat-plugin-card"),
  ];
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual([
    "discord, Needs configuration",
    "calendar",
  ]);
  expect(rows()[0].textContent).toContain("Send and receive Discord messages");
  expect(rows()[0].textContent).not.toContain("Needs configuration");
  expect(
    rows()[0].querySelector(".stelis-chat-plugin-icon .stelis-chat-attention"),
  ).not.toBeNull();
  expect(rows()[1].querySelector(".stelis-chat-attention")).toBeNull();
  expect(rows()[0].querySelector("img")?.getAttribute("src")).toBe(
    "https://example.com/discord.svg",
  );
  expect(rows()[1].querySelector(".stelis-chat-plugin-icon")?.textContent).toBe(
    "C",
  );
  await act(async () =>
    rows()[0].querySelector("img")!.dispatchEvent(new Event("error")),
  );
  expect(rows()[0].querySelector("img")).toBeNull();
  expect(rows()[0].querySelector(".stelis-chat-plugin-icon")?.textContent).toBe(
    "D",
  );
  expect(
    chatRoot().querySelector(".stelis-chat-settings strong")?.textContent,
  ).toBe("Settings");
  expect(button("Plugins")?.className).toContain(
    "stelis-chat-settings-section",
  );
  expect(button("Plugins")?.getAttribute("aria-current")).toBe("true");
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent,
  ).toBe("Plugins");
  expect(chatRoot().querySelector("h2")).toBeNull();
  expect(chatRoot().querySelector('input[type="search"]')).toBeNull();
  expect(button("Back")).toBeNull();
  await click(rows()[0]);
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent,
  ).toBe("Plugins › discord");
  expect(chatRoot().querySelector("h2")).toBeNull();
  expect(form()).not.toBeNull();
  await click(button("Back"));
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual([
    "discord, Needs configuration",
    "calendar",
  ]);
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent,
  ).toBe("Plugins");
  expect(button("Back")).toBeNull();
});

test("a field with an options source renders the picker, saves the chosen ID, and omits it once cleared", async () => {
  const writes: unknown[] = [];
  let current = {
    name: "routing",
    configured: true,
    values: {} as Record<string, unknown>,
    schema: {
      type: "object",
      properties: {
        channelId: {
          type: "string",
          title: "Reply channel",
          description: "Where replies go.",
          "x-stelis-options": {
            plugin: "routing",
            source: "channels",
            label: "Channel",
          },
        },
      },
    },
  };
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes("/api/queries/stelis.ReadPluginOptions?")) {
      return json({
        options: [{ value: "10", label: "First server / #general" }],
      });
    }
    if (url.endsWith("/api/plugins/routing/settings")) {
      const { values } = JSON.parse(String(options?.body));
      writes.push(values);
      current = { ...current, values };
      return json(current);
    }
    if (url.includes("/api/queries/stelis.ListPlugins?")) {
      return json({ plugins: [current] });
    }
    return json({ bots: [], chats: [], sessions: [] });
  });
  vi.stubGlobal("fetch", fetch);
  await openPlugins();
  await click(chatRoot().querySelector(".stelis-chat-plugin-row"));
  await settle();
  const picker = () =>
    chatRoot().querySelector('[aria-label="Reply channel"]')!;
  const option = (text: string) =>
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === text,
    ) ?? null;
  expect(picker().getAttribute("role")).toBe("combobox");
  expect(
    chatRoot().getElementById(picker().getAttribute("aria-describedby")!)
      ?.textContent,
  ).toBe("Where replies go.");
  await click(picker());
  await settle();
  await click(option("First server / #general"));
  await submit(form());
  expect(writes).toEqual([{ channelId: "10" }]);
  expect(picker().textContent).toBe("First server / #general");
  await click(picker());
  await settle();
  await click(option("None"));
  await submit(form());
  expect(writes[1]).toEqual({});
});
