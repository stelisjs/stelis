import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SendChatMessage } from "stelisjs/events";
import { app, bots, dispatch, expectRejected } from "stelisjs/testing";
import { GenerateImage } from "../commands/commands.ts";
import { VISUALISER } from "../events/schema.ts";
import { arabesqueId } from "../seedData.ts";
import { initial, reduce, StoreEvent } from "../ui/shop/state.ts";

const rendered = Buffer.from("rendered kitchen");
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let gemini: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  gemini = vi.fn<typeof fetch>(async () =>
    reply({
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [{ type: "image", mime_type: "image/png", data: rendered.toString("base64") }],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", gemini);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function sendKitchen(content: string) {
  const files = await app().attachments.write([
    {
      filename: "kuhinja.jpg",
      mediaType: "image/jpeg",
      open: async () => Readable.from([Buffer.from("client kitchen")]),
    },
  ]);
  const { chatId } = (await dispatch(SendChatMessage, {
    bot: VISUALISER,
    content,
    attachments: files,
  })) as { chatId: string };
  return { chatId, photoId: files[0]!.attachmentId };
}

function shop() {
  return app().log.reduce((folded, envelope) => {
    const event = StoreEvent.safeParse(envelope);
    return event.success ? reduce(folded, event.data) : folded;
  }, initial);
}

describe("the visualiser", () => {
  test("tiles the client's photo with the chosen shape and colours and shows it in the shop", async () => {
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        const generated = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004", "017"],
          finish: "sjaj",
          prompt: "Tile the backsplash between the worktop and the wall cabinets, 9 tiles across.",
        });
        expect(generated).toMatchObject({ status: "done" });
        await session.say("Pločice su na zidu iznad radne ploče.");
      },
    });

    const { chatId } = await sendKitchen("Pločica: Arabesque\nBoje: 004, 017");
    await app().settled();

    const [url, init] = gemini.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init?.headers).toMatchObject({ "x-goog-api-key": "test-key" });
    const body = JSON.parse(init!.body as string);
    expect(body.model).toBe("gemini-nano-banana-2.1");
    expect(body.input.map((part: { type: string }) => part.type)).toEqual([
      "text",
      "image",
      "image",
    ]);
    expect(body.input[0].text).toContain("9 tiles across");
    expect(body.input[0].text).toContain("004 (#90231f)");
    expect(body.input[0].text).toContain("glossy");
    expect(Buffer.from(body.input[1].data, "base64").toString()).toBe("client kitchen");
    expect(body.input[2].mime_type).toBe("image/jpeg");

    const room = shop().rooms[chatId]!;
    expect(room.running).toEqual([]);
    expect(
      room.messages.map(({ from, text, files }) => ({ from, text, files: files.length })),
    ).toEqual([
      { from: "client", text: "Pločica: Arabesque\nBoje: 004, 017", files: 1 },
      { from: "studio", text: "Arabesque, boje 004, 017", files: 1 },
      { from: "studio", text: "Pločice su na zidu iznad radne ploče.", files: 0 },
    ]);
    const image = room.messages[1]!.files[0]!;
    expect(image.mediaType).toBe("image/png");
    expect(Buffer.from(await app().attachments.read(image.attachmentId)).toString()).toBe(
      "rendered kitchen",
    );
  });

  test("passes on why the image model refused", async () => {
    gemini.mockResolvedValue(reply({ error: { message: "quota exceeded" } }, 429));
    let outcome: unknown;
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        outcome = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          prompt: "Tile the wall.",
        });
      },
    });
    await sendKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "Model za slike nije vratio sliku: quota exceeded",
    });
  });

  test("refuses outside a visualiser chat", async () => {
    const { photoId } = await sendKitchen("Boje: 004");
    await expectRejected(
      GenerateImage,
      { photoId, tileId: arabesqueId, colours: ["004"], finish: "mat", prompt: "Tile the wall." },
      "Ta fotografija nije poslana u ovaj razgovor.",
    );
    expect(gemini).not.toHaveBeenCalled();
  });
});
