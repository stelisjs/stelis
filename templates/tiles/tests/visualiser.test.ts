import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ChatOpened, SendChatMessage, type Attachment } from "stelisjs/events";
import { app, bots, dispatch, emit, expectRejected, state } from "stelisjs/testing";
import { GenerateImage, RequestVisualisation } from "../commands/commands.ts";
import { ASSISTANT, VISUALISATION_FAILED, VISUALISER } from "../events/schema.ts";
import { samplePath } from "../handlers/visualiser.ts";
import { ofEnquiry, visualisations } from "../projections/visualisations.ts";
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

const enquiryId = randomUUID();
const clientId = randomUUID();

async function openChat(bot = VISUALISER) {
  const chatId = randomUUID();
  await emit(ChatOpened, { chatId, bot });
  return chatId;
}

const kitchen = async (mediaType = "image/jpeg") =>
  (
    await app().attachments.write([
      {
        filename: "kuhinja.jpg",
        mediaType,
        open: async () => Readable.from([Buffer.from("client kitchen")]),
      },
    ])
  )[0]!;

const asked = (chatId: string, message = "Boje: 004", photo?: Attachment) => ({
  enquiryId,
  clientId,
  chatId,
  tileId: arabesqueId,
  colours: ["004", "017"],
  finish: "sjaj" as const,
  layout: "Ravno",
  message,
  photo,
});

const request = (chatId: string, message?: string, photo?: Attachment) =>
  dispatch(RequestVisualisation, asked(chatId, message, photo)) as Promise<{
    visualisationId: string;
  }>;

async function sendKitchen(content: string) {
  const photo = await kitchen();
  const { chatId } = (await dispatch(SendChatMessage, {
    bot: VISUALISER,
    content,
    attachments: [photo],
  })) as { chatId: string };
  return { chatId, photoId: photo.attachmentId };
}

async function visualiseKitchen(content: string) {
  const chatId = await openChat();
  const photo = await kitchen();
  const { visualisationId } = await request(chatId, content, photo);
  return { chatId, photoId: photo.attachmentId, visualisationId };
}

const visualisation = (visualisationId: string) => state(visualisations)[visualisationId];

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

    const { chatId, photoId, visualisationId } = await visualiseKitchen(
      "Pločica: Arabesque\nBoje: 004, 017",
    );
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

    const [shown] = ofEnquiry(showroom().visualisations, enquiryId);
    expect(shown).toMatchObject({
      visualisationId,
      clientId,
      chatId,
      tileId: arabesqueId,
      colours: ["004", "017"],
      layout: "Ravno",
      status: "rendered",
      photoId,
    });
    const { imageId } = shown as { imageId: string };
    expect(Buffer.from(await app().attachments.read(imageId)).toString()).toBe("rendered kitchen");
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
    const { visualisationId } = await visualiseKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({
      status: "failed",
      reason: "The image model returned no picture: quota exceeded",
    });
    expect(visualisation(visualisationId)).toMatchObject({
      status: "failed",
      reason: VISUALISATION_FAILED,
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
    const { visualisationId } = await visualiseKitchen("Boje: 999");
    await app().settled();
    expect(visualisation(visualisationId)).toMatchObject({
      status: "failed",
      reason: "Colour 999 is not on the colour chart.",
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
    const { visualisationId } = await visualiseKitchen("Boje: 004");
    await app().settled();
    expect(outcome).toMatchObject({
      status: "failed",
      reason: "oval.jpg is not a sample of Arabesque.",
    });
    expect(visualisation(visualisationId)).toMatchObject({ reason: VISUALISATION_FAILED });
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
    const { visualisationId } = await visualiseKitchen("Boje: 004");
    await vi.waitFor(() =>
      expect(app().log.some((entry) => entry.type === "stelis.RunSucceeded")).toBe(true),
    );
    await app().settled();
    expect(visualisation(visualisationId)).toMatchObject({ status: "pending" });

    finish();
    await app().settled();
    expect(visualisation(visualisationId)).toMatchObject({ status: "rendered" });
  });

  test("counts a session that ends without a picture as failed", async () => {
    bots({ [VISUALISER]: async () => {} });
    const { visualisationId } = await visualiseKitchen("Boje: 004");
    await app().settled();
    expect(visualisation(visualisationId)).toMatchObject({
      status: "failed",
      reason: VISUALISATION_FAILED,
    });
  });

  test("keeps the enquiry and the client on every visualisation and when it was asked for", async () => {
    const chatId = await openChat();
    const { visualisationId } = await request(chatId);
    expect(visualisation(visualisationId)).toMatchObject({
      enquiryId,
      clientId,
      chatId,
      status: "pending",
      requestedAt: expect.any(String),
    });
  });

  test("takes one visualisation at a time in a chat", async () => {
    const chatId = await openChat();
    await request(chatId);
    await expectRejected(
      RequestVisualisation,
      asked(chatId),
      "The previous picture is still being made.",
    );
  });

  test("takes visualisations only in a visualiser chat", async () => {
    const chatId = await openChat(ASSISTANT);
    await expectRejected(
      RequestVisualisation,
      asked(chatId),
      "This chat is not with the visualiser.",
    );
  });

  test("delivers the request and its photo to the visualiser in one step", async () => {
    let delivered: unknown;
    bots({ [VISUALISER]: async (session) => void (delivered = session.messages[0]) });
    const { photoId } = await visualiseKitchen("Boje: 004");
    await app().settled();
    expect(delivered).toMatchObject({
      content: "Boje: 004",
      attachments: [{ attachmentId: photoId }],
    });
    const types = app().log.map(({ type }) => type);
    expect(types.indexOf("VisualisationRequested")).toBeLessThan(
      types.indexOf("stelis.ChatMessageReceived"),
    );
  });

  test("refuses a file that is not a photo before asking for anything", async () => {
    const chatId = await openChat();
    await expectRejected(
      RequestVisualisation,
      asked(chatId, "Boje: 004", await kitchen("application/pdf")),
      "Send a photo of the room, not another kind of file.",
    );
    expect(state(visualisations)).toEqual({});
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
      "That photo was not sent in this chat.",
    );
    expect(openrouter).not.toHaveBeenCalled();
  });
});
