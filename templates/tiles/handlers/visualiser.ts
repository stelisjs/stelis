import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { defineHandler, type GetState, type HandlerSpec } from "stelisjs";
import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  ChatOpened,
  ChatToolStarted,
  projection,
  RunStarted,
  SendBotReply,
  SendChatMessage,
  type Attachment,
} from "stelisjs/events";
import { EndVisualiserSession, GenerateImage, RequestVisualisation } from "../commands/commands.ts";
import { chartColour, type ChartColour } from "../domain/colourChart.ts";
import {
  VisualisationFailed,
  VisualisationRendered,
  VisualisationRequested,
} from "../events/events.ts";
import { catalogue } from "../projections/catalogue.ts";
import { pendingIn, visualisations } from "../projections/visualisations.ts";
import { VISUALISATION_FAILED, VISUALISER } from "../events/schema.ts";
import { SAMPLES, type Sample } from "../samples.ts";

const MODEL = "meta/muse-image";
const IMAGES = "https://openrouter.ai/api/v1/images";

export const samplePath = (file: string) =>
  fileURLToPath(new URL(`../ui/showroom/images/${file}`, import.meta.url));

const uploads = projection([ChatMessageReceived], {
  initial: () => new Map<string, Attachment>(),
  reduce: (files, event) => {
    if (!ChatMessageReceived.is(event)) {
      return files;
    }
    for (const file of event.payload.attachments ?? []) {
      files.set(`${event.payload.chatId}/${file.attachmentId}`, file);
    }
    return files;
  },
});

const visualiserChats = projection([ChatOpened], {
  initial: () => new Set<string>(),
  reduce: (chats, event) => {
    if (
      ChatOpened.is(event) &&
      event.payload.bot === VISUALISER &&
      event.payload.channelId === undefined
    ) {
      chats.add(event.payload.chatId);
    }
    return chats;
  },
});

interface Attempt {
  runs: string[];
  generating: boolean;
}

const attempts = projection(
  [VisualisationRequested, VisualisationRendered, VisualisationFailed, RunStarted, ChatToolStarted],
  {
    initial: () => ({ chats: new Map<string, string>(), pending: new Map<string, Attempt>() }),
    reduce: (state, event) => {
      if (VisualisationRequested.is(event)) {
        state.chats.set(event.payload.chatId, event.payload.visualisationId);
        state.pending.set(event.payload.visualisationId, { runs: [], generating: false });
      } else if (VisualisationRendered.is(event) || VisualisationFailed.is(event)) {
        state.pending.delete(event.payload.visualisationId);
      } else if (RunStarted.is(event) && event.payload.runType === BOT_SESSION_RUN_TYPE) {
        const chatId = event.payload.tags["chatId"];
        const visualisationId = typeof chatId === "string" ? state.chats.get(chatId) : undefined;
        state.pending.get(visualisationId ?? "")?.runs.push(event.payload.runId);
      } else if (ChatToolStarted.is(event) && event.payload.tool === GenerateImage.name) {
        const attempt = state.pending.get(state.chats.get(event.payload.chatId) ?? "");
        if (attempt) {
          attempt.generating = true;
        }
      }
      return state;
    },
  },
);

const now = () => new Date().toISOString();

interface Asked {
  visualisationId: string;
  enquiryId: string;
  clientId: string;
}

const failed = ({ visualisationId, enquiryId, clientId }: Asked, reason: string) =>
  VisualisationFailed.create({ visualisationId, enquiryId, clientId, reason, at: now() });

export const requestVisualisation = defineHandler({
  trigger: RequestVisualisation,
  handler: async ({ payload }, { getState, emit, sendCommand }) => {
    const { message, photo, ...asked } = payload;
    if (!(await getState(visualiserChats)).has(asked.chatId)) {
      throw new Error("This chat is not with the visualiser.");
    }
    if (pendingIn(await getState(visualisations), asked.chatId)) {
      throw new Error("The previous picture is still being made.");
    }
    const tile = (await getState(catalogue)).plocice[asked.tileId];
    if (!tile || tile.povucena) {
      throw new Error("Plocica is not in the catalogue.");
    }
    if (photo && !photo.mediaType.startsWith("image/")) {
      throw new Error("Send a photo of the room, not another kind of file.");
    }
    const visualisation = { visualisationId: randomUUID(), ...asked };
    await emit(VisualisationRequested.create({ ...visualisation, at: now() }));
    const delivered = await sendCommand(
      SendChatMessage.create({
        bot: VISUALISER,
        chatId: asked.chatId,
        content: message,
        attachments: photo && [photo],
      }),
    );
    if (delivered.status !== "done") {
      await emit(failed(visualisation, VISUALISATION_FAILED));
      throw new Error(delivered.reason ?? VISUALISATION_FAILED);
    }
    return { visualisationId: visualisation.visualisationId };
  },
});

export const abandonedBy = async (getState: GetState, runId: string) => {
  const ended = [...(await getState(attempts)).pending].find(
    ([, attempt]) => attempt.runs.includes(runId) && !attempt.generating,
  );
  return ended && (await getState(visualisations))[ended[0]];
};

export const endVisualiserSession = defineHandler({
  trigger: EndVisualiserSession,
  handler: async ({ payload }, { getState, emit }) => {
    const visualisation = await abandonedBy(getState, payload.runId);
    if (visualisation) {
      await emit(failed(visualisation, VISUALISATION_FAILED));
    }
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
  if (!key) {
    throw new Error("OPENROUTER_API_KEY is not set on the server.");
  }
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
    throw new Error(`The image model returned no picture: ${why}`);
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
  { getState, attachments, log, sendCommand, emit, signal },
) => {
  const upload = (await getState(uploads)).get(`${chatId}/${payload.photoId}`);
  if (runId === undefined || !upload) {
    throw new Error("That photo was not sent in this chat.");
  }
  if (!upload.mediaType.startsWith("image/")) {
    throw new Refusal("Send a photo of the room, not another kind of file.");
  }
  const tile = (await getState(catalogue)).plocice[payload.tileId];
  if (!tile || tile.povucena) {
    throw new Refusal("Plocica is not in the catalogue.");
  }
  const known = SAMPLES[tile.plocicaId];
  if (!known) {
    throw new Refusal(`${tile.naziv} cannot be shown in a room yet.`);
  }
  const samples = payload.samples.map((file) => {
    const sample = known.find(
      (candidate) => candidate.file === file || samplePath(candidate.file) === file,
    );
    if (!sample) {
      throw new Error(`${file} is not a sample of ${tile.naziv}.`);
    }
    return sample;
  });
  const colours = payload.colours.map((code) => {
    const colour = chartColour(code);
    if (!colour) {
      throw new Refusal(`Colour ${code} is not on the colour chart.`);
    }
    return colour;
  });
  if (!attachments) {
    throw new Error("The server has nowhere to store the picture.");
  }

  const prompt = [
    payload.prompt,
    `The first image is the client's room; edit it. The other images show the ${tile.naziv} tile in other glazes: ${samples.map(shown).join("; ")}. Copy its outline, its proportions and the way the pieces are laid, but not its glaze. Each tile measures ${tile.dimenzije}.`,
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
        filename: `${tile.naziv.toLowerCase().replace(/\W+/g, "-")}-${payload.colours.join("-")}.${image.mediaType.split("/")[1] ?? "png"}`,
        mediaType: image.mediaType,
        open: async () => Readable.from([image.bytes]),
      },
    ],
    signal,
  );
  try {
    await sendCommand(
      SendBotReply.create({
        chatId,
        runId,
        content: `${tile.naziv}, boje ${payload.colours.join(", ")}`,
        attachments: [file!],
      }),
      { await: false },
    );
  } catch (error) {
    await attachments.remove([file!]);
    throw error;
  }
  const visualisation = pendingIn(await getState(visualisations), chatId);
  if (visualisation) {
    const { visualisationId, enquiryId, clientId } = visualisation;
    await emit(
      VisualisationRendered.create({
        visualisationId,
        enquiryId,
        clientId,
        photoId: upload.attachmentId,
        imageId: file!.attachmentId,
        at: now(),
      }),
    );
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
      const reason = error instanceof Refusal ? error.message : VISUALISATION_FAILED;
      const visualisation = pendingIn(await context.getState(visualisations), chatId);
      if (visualisation) {
        await context.emit(failed(visualisation, reason));
      }
      if (runId !== undefined && !context.signal.aborted) {
        await context.sendCommand(
          SendBotReply.create({
            chatId,
            runId,
            content: reason,
          }),
          { await: false },
        );
      }
      throw error;
    }
  },
});
