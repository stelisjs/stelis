import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { defineHandler, type HandlerSpec } from "stelisjs";
import { ChatMessageReceived, projection, SendBotReply, type Attachment } from "stelisjs/events";
import { GenerateImage } from "../commands/commands.ts";
import { chartColour, type ChartColour } from "../domain/colourChart.ts";
import { catalogue } from "../projections/catalogue.ts";
import { VISUALISATION_FAILED } from "../events/schema.ts";
import { SAMPLES, type Sample } from "../samples.ts";

const MODEL = "meta/muse-image";
const IMAGES = "https://openrouter.ai/api/v1/images";

export const samplePath = (file: string) =>
  fileURLToPath(new URL(`../ui/showroom/images/${file}`, import.meta.url));

const uploads = projection([ChatMessageReceived], {
  initial: () => new Map<string, Attachment>(),
  reduce: (files, event) => {
    if (!ChatMessageReceived.is(event)) return files;
    for (const file of event.payload.attachments ?? [])
      files.set(`${event.payload.chatId}/${file.attachmentId}`, file);
    return files;
  },
});

class Refusal extends Error {}

interface Picture {
  bytes: Uint8Array;
  mediaType: string;
}

interface Generation {
  data?: { b64_json?: string; media_type?: string }[];
  error?: { message?: string };
}

async function render(
  prompt: string,
  pictures: Picture[],
  signal: AbortSignal,
  log: (text: string) => void,
): Promise<Picture> {
  const key = process.env["OPENROUTER_API_KEY"];
  if (!key) throw new Error("Na serveru nedostaje OPENROUTER_API_KEY.");
  const response = await fetch(IMAGES, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      input_references: pictures.map(({ bytes, mediaType }) => ({
        type: "image_url",
        image_url: { url: `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}` },
      })),
    }),
  });
  const raw = response.clone();
  const body = (await response.json().catch(() => ({}))) as Generation;
  const image = body.data?.find((item) => item.b64_json);
  if (!response.ok || !image?.b64_json) {
    log(`${MODEL} answered HTTP ${response.status}:\n${await raw.text()}`);
    const why = body.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Model za slike nije vratio sliku: ${why}`);
  }
  return {
    bytes: Buffer.from(image.b64_json, "base64"),
    mediaType: image.media_type ?? "image/png",
  };
}

const swatch = ({ code, hex }: ChartColour) => `${code} (${hex})`;

const shown = ({ glaze }: Sample, index: number) => `image ${index + 2} in ${glaze}`;

const generate: HandlerSpec<typeof GenerateImage>["handler"] = async (
  { payload, runId, correlationId: chatId },
  { fold, attachments, log, send, signal },
) => {
  const upload = (await fold(uploads)).get(`${chatId}/${payload.photoId}`);
  if (runId === undefined || !upload)
    throw new Error("Ta fotografija nije poslana u ovaj razgovor.");
  if (!upload.mediaType.startsWith("image/"))
    throw new Refusal("Pošaljite fotografiju prostora, ne drugu datoteku.");
  const tile = (await fold(catalogue)).tiles[payload.tileId];
  if (!tile || tile.retired) throw new Refusal("Te pločice nema u katalogu.");
  const known = SAMPLES[tile.tileId];
  if (!known) throw new Refusal(`${tile.name} još ne možemo prikazati u prostoru.`);
  const samples = payload.samples.map((file) => {
    const sample = known.find(
      (candidate) => candidate.file === file || samplePath(candidate.file) === file,
    );
    if (!sample) throw new Error(`${file} nije uzorak pločice ${tile.name}.`);
    return sample;
  });
  const colours = payload.colours.map((code) => {
    const colour = chartColour(code);
    if (!colour) throw new Refusal(`Boje ${code} nema na karti boja.`);
    return colour;
  });
  if (!attachments) throw new Error("Server nema gdje spremiti sliku.");

  const prompt = [
    payload.prompt,
    `The first image is the client's room; edit it. The other images show the ${tile.name} tile in other glazes: ${samples.map(shown).join("; ")}. Copy its outline, its proportions and the way the pieces are laid, but not its glaze. Each tile measures ${tile.size}.`,
    `Glaze the tiles ${payload.finish === "sjaj" ? "glossy" : "matte"} in these colours instead, in this order: ${colours.map(swatch).join(", ")}.`,
  ].join("\n\n");
  const pictures = [
    { bytes: await attachments.read(upload.attachmentId), mediaType: upload.mediaType },
    ...(await Promise.all(
      samples.map(async ({ file }) => ({
        bytes: await readFile(samplePath(file)),
        mediaType: "image/jpeg",
      })),
    )),
  ];
  log(
    [
      `${MODEL} request for chat ${chatId}`,
      ...[upload.filename, ...payload.samples].map(
        (name, index) =>
          `image ${index + 1}: ${name} (${pictures[index]!.mediaType}, ${pictures[index]!.bytes.byteLength} bytes)`,
      ),
      `prompt:\n${prompt}`,
    ].join("\n"),
  );
  const image = await render(prompt, pictures, signal, log);
  const [file] = await attachments.write(
    [
      {
        filename: `${tile.name.toLowerCase().replace(/\W+/g, "-")}-${payload.colours.join("-")}.${image.mediaType.split("/")[1] ?? "png"}`,
        mediaType: image.mediaType,
        open: async () => Readable.from([image.bytes]),
      },
    ],
    signal,
  );
  try {
    await send(
      SendBotReply.create({
        chatId,
        runId,
        content: `${tile.name}, boje ${payload.colours.join(", ")}`,
        attachments: [file!],
      }),
    );
  } catch (error) {
    await attachments.remove([file!]);
    throw error;
  }
  return { attachmentId: file!.attachmentId };
};

export const generateImage = defineHandler({
  trigger: GenerateImage,
  handler: async (command, context) => {
    try {
      return await generate(command, context);
    } catch (error) {
      const { runId, correlationId: chatId } = command;
      if (runId !== undefined && !context.signal.aborted)
        await context.send(
          SendBotReply.create({
            chatId,
            runId,
            content: error instanceof Refusal ? error.message : VISUALISATION_FAILED,
          }),
        );
      throw error;
    }
  },
});
