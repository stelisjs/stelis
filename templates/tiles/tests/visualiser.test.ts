import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SendChatMessage } from "stelisjs/events";
import { app, bots, dispatch, expectRejected } from "stelisjs/testing";
import { GenerateImage } from "../commands/commands.ts";
import { VISUALISATION_FAILED, VISUALISER } from "../events/schema.ts";
import { samplePath } from "../handlers/visualiser.ts";
import { arabesqueId } from "../seedData.ts";
import { initial, reduce, StoreEvent } from "../ui/showroom/state.ts";

const rendered = Buffer.from("rendered kitchen");
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let openrouter: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  openrouter = vi.fn<typeof fetch>(async () =>
    reply({ data: [{ b64_json: rendered.toString("base64"), media_type: "image/png" }] }),
  );
  vi.stubGlobal("fetch", openrouter);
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

function showroom() {
  return app().log.reduce((folded, envelope) => {
    const event = StoreEvent.safeParse(envelope);
    return event.success ? reduce(folded, event.data) : folded;
  }, initial);
}

describe("the visualiser", () => {
  test("tiles the client's photo with the chosen shape and colours and shows it in the showroom", async () => {
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        const generated = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004", "017"],
          finish: "sjaj",
          samples: ["arabesque.jpg", "boje/arabesque-moss.jpg"],
          prompt: "Tile the backsplash between the worktop and the wall cabinets, 9 tiles across.",
        });
        expect(generated).toMatchObject({ status: "done" });
      },
    });

    const { chatId } = await sendKitchen("Pločica: Arabesque\nBoje: 004, 017");
    await app().settled();

    const [url, init] = openrouter.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/images");
    expect(init?.headers).toMatchObject({ authorization: "Bearer test-key" });
    const body = JSON.parse(init!.body as string);
    expect(body.model).toBe("meta/muse-image");
    expect(body.prompt).toContain("9 tiles across");
    expect(body.prompt).toContain("004 (#90231f)");
    expect(body.prompt).toContain("glossy");
    expect(body.prompt).toContain("image 2 in a single deep wine red; image 3 in Moss");
    const [photo, ...samples] = body.input_references.map(
      (part: { image_url: { url: string } }) => part.image_url.url,
    );
    expect(photo).toBe(
      `data:image/jpeg;base64,${Buffer.from("client kitchen").toString("base64")}`,
    );
    expect(samples).toHaveLength(2);
    expect(samples[0]).toMatch(/^data:image\/jpeg;base64,/);

    const room = showroom().rooms[chatId]!;
    expect(room.running).toEqual([]);
    expect(
      room.messages.map(({ from, text, files }) => ({ from, text, files: files.length })),
    ).toEqual([
      { from: "client", text: "Pločica: Arabesque\nBoje: 004, 017", files: 1 },
      { from: "studio", text: "Arabesque, boje 004, 017", files: 1 },
    ]);
    const image = room.messages[1]!.files[0]!;
    expect(image.mediaType).toBe("image/png");
    expect(Buffer.from(await app().attachments.read(image.attachmentId)).toString()).toBe(
      "rendered kitchen",
    );
  });

  test("tells the client it failed and keeps the image model's reason for the bot", async () => {
    openrouter.mockResolvedValue(reply({ error: { message: "quota exceeded" } }, 429));
    let outcome: unknown;
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        outcome = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          samples: ["arabesque.jpg"],
          prompt: "Tile the wall.",
        });
      },
    });
    const { chatId } = await sendKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({
      status: "failed",
      reason: "Model za slike nije vratio sliku: quota exceeded",
    });
    expect(showroom().rooms[chatId]!.messages.at(-1)).toMatchObject({
      from: "studio",
      text: VISUALISATION_FAILED,
      files: [],
    });
  });

  test("tells the client which colour is not on the chart", async () => {
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["999"],
          finish: "mat",
          samples: ["arabesque.jpg"],
          prompt: "Tile the wall.",
        });
      },
    });
    const { chatId } = await sendKitchen("Boje: 999");
    await app().settled();
    expect(showroom().rooms[chatId]!.messages.at(-1)).toMatchObject({
      from: "studio",
      text: "Boje 999 nema na karti boja.",
    });
    expect(openrouter).not.toHaveBeenCalled();
  });

  test("accepts a sample by the path the bot read it from", async () => {
    let outcome: unknown;
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        outcome = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          samples: [samplePath("arabesque.jpg")],
          prompt: "Tile the wall.",
        });
      },
    });
    await sendKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({ status: "done" });
    expect(JSON.parse(openrouter.mock.calls[0]![1]!.body as string).prompt).toContain(
      "image 2 in a single deep wine red",
    );
  });

  test("fails a sample that belongs to another tile without telling the client why", async () => {
    let outcome: unknown;
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        outcome = await session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          samples: ["oval.jpg"],
          prompt: "Tile the wall.",
        });
      },
    });
    const { chatId } = await sendKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({
      status: "failed",
      reason: "oval.jpg nije uzorak pločice Arabesque.",
    });
    expect(showroom().rooms[chatId]!.messages.at(-1)).toMatchObject({ text: VISUALISATION_FAILED });
    expect(openrouter).not.toHaveBeenCalled();
  });

  test("keeps waiting for a picture that arrives after the session ends", async () => {
    let finish!: () => void;
    const rendering = new Promise<void>((started) =>
      openrouter.mockImplementation(() => {
        started();
        return new Promise((done) => {
          finish = () =>
            done(
              reply({ data: [{ b64_json: rendered.toString("base64"), media_type: "image/png" }] }),
            );
        });
      }),
    );
    bots({
      [VISUALISER]: async (session) => {
        const [photo] = session.messages[0]!.attachments!;
        void session.tool(GenerateImage, {
          photoId: photo!.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          samples: ["arabesque.jpg"],
          prompt: "Tile the wall.",
        });
        await rendering;
      },
    });
    const { chatId } = await sendKitchen("Boje: 004");
    await vi.waitFor(() => expect(showroom().rooms[chatId]!.running).toEqual([]));
    expect(showroom().rooms[chatId]).toMatchObject({ generating: true, failed: false });

    finish();
    await app().settled();
    const room = showroom().rooms[chatId]!;
    expect(room).toMatchObject({ generating: false, failed: false });
    expect(room.messages.at(-1)!.files).toHaveLength(1);
  });

  test("counts a session that ends without a picture as failed", async () => {
    bots({ [VISUALISER]: async () => {} });
    const { chatId } = await sendKitchen("Boje: 004");
    await app().settled();
    expect(showroom().rooms[chatId]).toMatchObject({ running: [], failed: true });
  });

  test("refuses outside a visualiser chat", async () => {
    const { photoId } = await sendKitchen("Boje: 004");
    await expectRejected(
      GenerateImage,
      {
        photoId,
        tileId: arabesqueId,
        colours: ["004"],
        finish: "mat",
        samples: ["arabesque.jpg"],
        prompt: "Tile the wall.",
      },
      "Ta fotografija nije poslana u ovaj razgovor.",
    );
    expect(openrouter).not.toHaveBeenCalled();
  });
});
