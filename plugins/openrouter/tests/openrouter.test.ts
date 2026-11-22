import { Readable } from "node:stream";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  app,
  appended,
  dispatch,
  expectRejected,
  setupApp,
  testApp,
} from "stelisjs/testing";
import { createOpenRouterPlugin, GenerateImage } from "../config.js";
import { local } from "stelisjs";

const IMAGES = "https://openrouter.ai/api/v1/images";
const KEY = "sk-or-env-key";
const PICTURE = Buffer.from("a tiled kitchen");

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let openRouter: ReturnType<typeof vi.fn<typeof fetch>>;

const request = () => {
  const [url, init] = openRouter.mock.calls[0]!;
  return {
    url,
    authorization: new Headers(init?.headers).get("authorization"),
    body: JSON.parse(init?.body as string) as Record<string, unknown>,
  };
};

const upload = async (text: string, mediaType: string) => {
  const [file] = await app().attachments.write([
    {
      filename: "room.jpg",
      mediaType,
      open: async () => Readable.from([Buffer.from(text)]),
    },
  ]);
  return file!;
};

setupApp(
  {
    api: local({ db: "postgres://localhost/test" }),
    plugins: [createOpenRouterPlugin()],
    events: {},
  },
  { beforeEach, afterEach },
);

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", KEY);
  openRouter = vi.fn<typeof fetch>(async () =>
    reply({
      data: [
        { b64_json: PICTURE.toString("base64"), media_type: "image/webp" },
      ],
    }),
  );
  vi.stubGlobal("fetch", openRouter);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("generating an image", () => {
  test("sends the prompt and reference images and stores the picture that comes back", async () => {
    const room = await upload("room", "image/jpeg");

    const { image } = await dispatch(GenerateImage, {
      model: "meta/muse-image",
      prompt: "Tile the wall.",
      images: [room],
      filename: "kitchen",
    });

    expect(request()).toEqual({
      url: IMAGES,
      authorization: `Bearer ${KEY}`,
      body: {
        model: "meta/muse-image",
        prompt: "Tile the wall.",
        input_references: [
          {
            type: "image_url",
            image_url: {
              url: `data:image/jpeg;base64,${Buffer.from("room").toString("base64")}`,
            },
          },
        ],
      },
    });
    expect(image).toMatchObject({
      filename: "kitchen.webp",
      mediaType: "image/webp",
    });
    expect(
      Buffer.from(await app().attachments.read(image.attachmentId)),
    ).toEqual(PICTURE);
    expect(JSON.stringify(appended())).not.toContain(KEY);
  });

  test("refuses without an API key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");

    await expectRejected(
      GenerateImage,
      { model: "meta/muse-image", prompt: "Tile the wall." },
      /OPENROUTER_API_KEY/,
    );
    expect(openRouter).not.toHaveBeenCalled();
  });

  test("passes on OpenRouter's HTTP error", async () => {
    openRouter.mockResolvedValueOnce(
      reply({ error: { message: "Insufficient credits" } }, 402),
    );

    await expectRejected(
      GenerateImage,
      { model: "meta/muse-image", prompt: "Tile the wall." },
      /HTTP 402: Insufficient credits/,
    );
  });

  test("fails when the answer holds no image", async () => {
    openRouter.mockResolvedValueOnce(reply({ data: [] }));

    await expectRejected(
      GenerateImage,
      { model: "meta/muse-image", prompt: "Tile the wall." },
      /meta\/muse-image answered with no image/,
    );
  });
});

test("takes the API key from the plugin's option before the environment", async () => {
  const configured = await testApp({
    api: local({ db: "postgres://localhost/test" }),
    plugins: [createOpenRouterPlugin({ apiKey: "sk-or-option-key" })],
    events: {},
  });
  try {
    const outcome = await configured.send(
      GenerateImage.create({
        model: "meta/muse-image",
        prompt: "Tile the wall.",
      }),
    );

    expect(outcome.status).toBe("done");
    expect(request().authorization).toBe("Bearer sk-or-option-key");
  } finally {
    await configured.stop();
  }
});
