import { afterEach, expect, test, vi } from "vitest";
import { openBookChat } from "../ui/cookbook/chat-client.ts";
import { botConfig, templateBotConfig } from "../bots/config.ts";

afterEach(() => vi.unstubAllGlobals());
const apiChat = (chatId: string) => ({ chatId, channel: { kind: "api" } });

test("opens ProgrammerBot's own conversation", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ chats: [] }))
    .mockResolvedValueOnce(Response.json({ chatId: "template" }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ chats: [apiChat("template")] }));
  vi.stubGlobal("fetch", fetch);
  expect(await openBookChat("http://localhost:1234", templateBotConfig.name)).toBe("template");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "http://localhost:1234/api/chats?bot=ProgrammerBot",
    "http://localhost:1234/api/bots/ProgrammerBot/chats",
    "http://localhost:1234/api/chats?bot=ProgrammerBot",
  ]);
});

test("reuses the first API chat without creating another", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      chats: [{ chatId: "discord", channel: { kind: "discord" } }, apiChat("book"), apiChat("cli")],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  expect(await openBookChat("http://localhost:1234")).toBe("book");
  expect(fetch).toHaveBeenCalledOnce();
});

test.each([false, true])(
  "uses the same chat as event replay after creating one, concurrent open: %s",
  async (concurrent) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ chats: [] }))
      .mockResolvedValueOnce(Response.json({ chatId: "created" }, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json({
          chats: [...(concurrent ? [apiChat("other-browser")] : []), apiChat("created")],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    expect(await openBookChat("http://localhost:1234")).toBe(
      concurrent ? "other-browser" : "created",
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `http://localhost:1234/api/chats?bot=${botConfig.name}`,
      `http://localhost:1234/api/bots/${botConfig.name}/chats`,
      `http://localhost:1234/api/chats?bot=${botConfig.name}`,
    ]);
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
  },
);
