import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { defineHandler } from "stelisjs";
import { ChatMessageReceived, projection, SendBotReply, type Attachment } from "stelisjs/events";
import { GenerateImage } from "../commands/commands.ts";
import { chartColour, type ChartColour } from "../events/colourChart.ts";
import { ledger } from "../events/projection.ts";
import {
  arabesqueId,
  carvedReliefId,
  curveId,
  fishScaleId,
  lineaId,
  moduleId,
  mouldedReliefId,
  ovalId,
  waveId,
} from "../seedData.ts";

const MODEL = "gemini-nano-banana-2.1";
const INTERACTIONS = "https://generativelanguage.googleapis.com/v1beta/interactions";

const photo = (file: string) =>
  fileURLToPath(new URL(`../ui/shop/images/${file}`, import.meta.url));

export const REFERENCE_PHOTOS: Record<string, string> = {
  [arabesqueId]: photo("arabesque.jpg"),
  [ovalId]: photo("oval.jpg"),
  [fishScaleId]: photo("fish-scale.jpg"),
  [lineaId]: photo("linea.jpg"),
  [moduleId]: photo("module.jpg"),
  [curveId]: photo("curve.jpg"),
  [waveId]: photo("wave.jpg"),
  [mouldedReliefId]: photo("reljefne-kalup.jpg"),
  [carvedReliefId]: photo("reljefne-rezbarene.jpg"),
};

const uploads = projection([ChatMessageReceived], {
  initial: () => new Map<string, Attachment>(),
  reduce: (files, event) => {
    if (!ChatMessageReceived.is(event)) return files;
    for (const file of event.payload.attachments ?? [])
      files.set(`${event.payload.chatId}/${file.attachmentId}`, file);
    return files;
  },
});

interface Picture {
  bytes: Uint8Array;
  mediaType: string;
}

interface Interaction {
  steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string }[] }[];
  errors?: { message?: string }[];
  error?: { message?: string };
}

async function render(prompt: string, pictures: Picture[], signal: AbortSignal): Promise<Picture> {
  const key = process.env["GEMINI_API_KEY"];
  if (!key) throw new Error("Vizualizacija nije uključena: na serveru nedostaje GEMINI_API_KEY.");
  const response = await fetch(INTERACTIONS, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      model: MODEL,
      input: [
        { type: "text", text: prompt },
        ...pictures.map(({ bytes, mediaType }) => ({
          type: "image",
          mime_type: mediaType,
          data: Buffer.from(bytes).toString("base64"),
        })),
      ],
      response_format: { type: "image" },
    }),
  });
  const body = (await response.json().catch(() => ({}))) as Interaction;
  const image = body.steps
    ?.flatMap((step) => (step.type === "model_output" ? (step.content ?? []) : []))
    .find((part) => part.type === "image" && part.data);
  if (!response.ok || !image?.data) {
    const why = body.error?.message ?? body.errors?.[0]?.message ?? `HTTP ${response.status}`;
    throw new Error(`Model za slike nije vratio sliku: ${why}`);
  }
  return { bytes: Buffer.from(image.data, "base64"), mediaType: image.mime_type ?? "image/png" };
}

const swatch = ({ code, hex }: ChartColour) => `${code} (${hex})`;

export const generateImage = defineHandler({
  trigger: GenerateImage,
  handler: async (
    { payload, runId, correlationId: chatId },
    { fold, attachments, send, signal },
  ) => {
    const upload = (await fold(uploads)).get(`${chatId}/${payload.photoId}`);
    if (runId === undefined || !upload)
      throw new Error("Ta fotografija nije poslana u ovaj razgovor.");
    if (!upload.mediaType.startsWith("image/"))
      throw new Error("Pošaljite fotografiju prostora, ne drugu datoteku.");
    const tile = (await fold(ledger)).tiles[payload.tileId];
    if (!tile || tile.retired) throw new Error("Te pločice nema u katalogu.");
    const reference = REFERENCE_PHOTOS[tile.tileId];
    if (!reference) throw new Error(`Za ${tile.name} nemamo fotografiju uzorka.`);
    const colours = payload.colours.map((code) => {
      const colour = chartColour(code);
      if (!colour) throw new Error(`Boje ${code} nema na karti boja.`);
      return colour;
    });
    if (!attachments) throw new Error("Server nema gdje spremiti sliku.");

    const image = await render(
      [
        payload.prompt,
        `The first image is the client's room; edit it. The second image shows the ${tile.name} tile: copy its outline, its proportions and the way the pieces are laid, but not its glaze colour. Each tile measures ${tile.size}.`,
        `Glaze the tiles ${payload.finish === "sjaj" ? "glossy" : "matte"} in these colours, in this order: ${colours.map(swatch).join(", ")}.`,
      ].join("\n\n"),
      [
        { bytes: await attachments.read(upload.attachmentId), mediaType: upload.mediaType },
        { bytes: await readFile(reference), mediaType: "image/jpeg" },
      ],
      signal,
    );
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
  },
});
