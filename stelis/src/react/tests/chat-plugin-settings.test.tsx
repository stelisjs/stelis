// @vitest-environment happy-dom
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import {
  click,
  mount,
  submit,
  type as typeInput,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const button = (text: string) =>
  [...document.querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent)?.trim() === text,
  ) ?? null;
const form = () => document.querySelector('form[aria-label="Plugin settings"]');
const input = (name: string) => {
  const label = [...document.querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(name),
  );
  return label ? document.getElementById(label.htmlFor) : null;
};
const demo = {
  name: "demo",
  configured: false,
  savedSecrets: [] as string[],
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
async function openPlugins() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bots={[]} />
    </StelisProvider>,
  );
  await click(document.querySelector(".stelis-chat-launcher"));
  await click(button("Settings"));
}

test("opens plugin settings from the launcher, renders typed defaults, saves, and retains a masked token", async () => {
  const writes: unknown[] = [];
  let current = structuredClone(demo);
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/api/plugins/demo/settings")) {
      const { values } = JSON.parse(String(options?.body));
      writes.push(values);
      const { token, ...visible } = values;
      current = {
        ...current,
        configured: true,
        values: visible,
        savedSecrets: ["token"],
      };
      return json(current);
    }
    if (url.endsWith("/api/plugins")) return json({ plugins: [current] });
    return json({ bots: [], chats: [], sessions: [] });
  });
  vi.stubGlobal("fetch", fetch);
  await openPlugins();
  await click(document.querySelector(".stelis-chat-plugin-row"));
  expect(input("Bot token")?.getAttribute("type")).toBe("password");
  const help = document.getElementById(input("Bot token")!.getAttribute("aria-describedby")!);
  expect(help?.textContent).toBe("Token from the Bot page in the Discord developer portal");
  expect(help?.querySelector("a")?.getAttribute("href")).toBe(
    "https://discord.com/developers/applications",
  );
  expect((input("Count") as HTMLInputElement).value).toBe("3");
  expect((input("Enabled") as HTMLInputElement).checked).toBe(true);
  expect(document.querySelector("textarea")?.value).toContain('"suffix"');
  await typeInput(input("Bot token"), "secret-token");
  await typeInput(input("Count"), "5");
  await click(input("Enabled"));
  await submit(form());
  expect(writes).toEqual([
    { token: "secret-token", count: 5, enabled: false, mode: "one", nested: { suffix: "!" } },
  ]);
  expect((input("Bot token") as HTMLInputElement).value).toBe("");
  expect((input("Bot token") as HTMLInputElement).required).toBe(false);
  expect(document.body.textContent).toContain("A value is saved. Leave blank to keep it.");
  expect(document.body.textContent).toContain("Settings saved.");
  await typeInput(input("Count"), "6");
  await submit(form());
  expect(writes[1]).toEqual({ count: 6, enabled: false, mode: "one", nested: { suffix: "!" } });
  await click(button("Back"));
  expect(form()).toBeNull();
  await click(document.querySelector(".stelis-chat-plugin-row"));
  expect((input("Count") as HTMLInputElement).value).toBe("6");
});

test("shows field validation without discarding the draft and recovers on retry", async () => {
  let fail = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/settings"))
        return fail
          ? json(
              {
                error: {
                  code: "invalid_plugin_settings",
                  message: "Check the highlighted settings.",
                  details: [{ path: ["token"], message: "Enter a valid value." }],
                },
              },
              400,
            )
          : json({ ...demo, configured: true, savedSecrets: ["token"] });
      return json({ plugins: [demo], bots: [], sessions: [] });
    }),
  );
  await openPlugins();
  await click(document.querySelector(".stelis-chat-plugin-row"));
  await typeInput(input("Bot token"), "draft-token");
  await submit(form());
  expect(input("Bot token")?.getAttribute("aria-invalid")).toBe("true");
  expect((input("Bot token") as HTMLInputElement).value).toBe("draft-token");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Check the highlighted settings.",
  );
  fail = false;
  await submit(form());
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).toContain("Settings saved.");
});

test("offers retry after a load failure, and handles plugins without settings and an empty list", async () => {
  let plugins: unknown[] = [
    {
      name: "plain",
      schema: null,
      configured: true,
      values: {},
      savedSecrets: [],
    },
  ];
  let fail = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/plugins")) {
        if (fail) throw new Error("Connection failed");
        return json({ plugins });
      }
      return json({ bots: [], sessions: [] });
    }),
  );
  await openPlugins();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Connection failed");
  fail = false;
  await click(button("Retry"));
  await click(document.querySelector(".stelis-chat-plugin-row"));
  expect(document.body.textContent).toContain("This plugin has no settings.");
  await click(button("Back"));
  await click(button("Chat"));
  plugins = [];
  await click(button("Settings"));
  expect(document.body.textContent).toContain("No plugins are installed.");
});

test("lists plugins directly in settings without search and opens the selected plugin", async () => {
  const plugins = [
    {
      ...demo,
      name: "discord",
      description: "Send and receive Discord messages",
      icon: "https://example.com/discord.svg",
    },
    { ...demo, name: "calendar", description: "Plan meetings and events" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ plugins, bots: [], sessions: [] })),
  );
  await openPlugins();
  const rows = () => [...document.querySelectorAll(".stelis-chat-plugin-card")];
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["discord", "calendar"]);
  expect(rows()[0].textContent).toContain("Send and receive Discord messages");
  expect(rows()[0].querySelector("img")?.getAttribute("src")).toBe(
    "https://example.com/discord.svg",
  );
  expect(rows()[1].querySelector(".stelis-chat-plugin-icon")?.textContent).toBe("C");
  await act(async () => rows()[0].querySelector("img")!.dispatchEvent(new Event("error")));
  expect(rows()[0].querySelector("img")).toBeNull();
  expect(rows()[0].querySelector(".stelis-chat-plugin-icon")?.textContent).toBe("D");
  expect(document.querySelector("h2")?.textContent).toBe("Plugins");
  expect(document.querySelector('input[type="search"]')).toBeNull();
  expect(button("Plugins")).toBeNull();
  expect(button("Back")).toBeNull();
  await click(button("discord"));
  expect(document.querySelector("h2")?.textContent).toBe("Plugin settings: discord");
  expect(form()).not.toBeNull();
  await click(button("Back"));
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["discord", "calendar"]);
  expect(button("Back")).toBeNull();
});
