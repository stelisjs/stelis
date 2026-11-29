import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineHandler, type GetState, type HandlerSpec } from "stelisjs";
import { GenerateImage as RenderImage } from "stelisjs/plugins/openrouter/commands";
import {
  BOT_SESSION_RUN_TYPE,
  ChannelMessageReceived,
  ChannelOpened,
  ChannelToolStarted,
  projection,
  RunStarted,
  SendBotReply,
  SendChannelMessage,
  type Attachment,
} from "stelisjs/events";
import {
  EndVisualiserSession,
  GenerateImage,
  RequestVisualisation,
} from "../commands/commands.ts";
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

export const samplePath = (file: string) =>
  fileURLToPath(new URL(`../ui/showroom/images/${file}`, import.meta.url));

const uploads = projection([ChannelMessageReceived], {
  initial: () => new Map<string, Attachment>(),
  reduce: (files, event) => {
    if (!ChannelMessageReceived.is(event)) {
      return files;
    }
    for (const file of event.payload.attachments ?? []) {
      files.set(`${event.payload.channelId}/${file.attachmentId}`, file);
    }
    return files;
  },
});

const visualiserChats = projection([ChannelOpened], {
  initial: () => new Set<string>(),
  reduce: (chats, event) => {
    if (
      ChannelOpened.is(event) &&
      event.payload.bots.some(({ bot }) => bot === VISUALISER)
    ) {
      chats.add(event.payload.channelId);
    }
    return chats;
  },
});

interface Attempt {
  runs: string[];
  generating: boolean;
}

const attempts = projection(
  [
    VisualisationRequested,
    VisualisationRendered,
    VisualisationFailed,
    RunStarted,
    ChannelToolStarted,
  ],
  {
    initial: () => ({
      chats: new Map<string, string>(),
      pending: new Map<string, Attempt>(),
    }),
    reduce: (state, event) => {
      if (VisualisationRequested.is(event)) {
        state.chats.set(event.payload.channelId, event.payload.visualisationId);
        state.pending.set(event.payload.visualisationId, {
          runs: [],
          generating: false,
        });
      } else if (
        VisualisationRendered.is(event) ||
        VisualisationFailed.is(event)
      ) {
        state.pending.delete(event.payload.visualisationId);
      } else if (
        RunStarted.is(event) &&
        event.payload.runType === BOT_SESSION_RUN_TYPE
      ) {
        const channelId = event.payload.tags["channelId"];
        const visualisationId =
          typeof channelId === "string"
            ? state.chats.get(channelId)
            : undefined;
        state.pending
          .get(visualisationId ?? "")
          ?.runs.push(event.payload.runId);
      } else if (
        ChannelToolStarted.is(event) &&
        event.payload.tool === GenerateImage.name
      ) {
        const attempt = state.pending.get(
          state.chats.get(event.payload.channelId) ?? "",
        );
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

const failed = (
  { visualisationId, enquiryId, clientId }: Asked,
  reason: string,
) =>
  VisualisationFailed.create({
    visualisationId,
    enquiryId,
    clientId,
    reason,
    at: now(),
  });

export const requestVisualisation = defineHandler({
  trigger: RequestVisualisation,
  handler: async ({ payload }, { getState, emit }) => {
    const { message, photo, ...asked } = payload;
    if (!(await getState(visualiserChats)).has(asked.channelId)) {
      throw new Error("This chat is not with the visualiser.");
    }
    if (pendingIn(await getState(visualisations), asked.channelId)) {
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
    const delivered = await SendChannelMessage.send({
      channelId: asked.channelId,
      content: [message, ...samplesOf(asked.tileId)].join("\n\n"),
      attachments: photo && [photo],
    });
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

const samplesOf = (tileId: string) => {
  const samples = SAMPLES[tileId] ?? [];
  return samples.length === 0
    ? []
    : [
        [
          `Samples of tile ${tileId}, each with the glaze it shows:`,
          ...samples.map(
            ({ file, glaze, layout }) =>
              `- \`${file}\`, at ${samplePath(file)}: ${glaze}${layout ? `; Slaganje: ${layout}` : ""}`,
          ),
        ].join("\n"),
      ];
};

class Refusal extends Error {}

const swatch = ({ code, hex }: ChartColour) => `${code} (${hex})`;

const shown = ({ glaze }: Sample, index: number) =>
  `image ${index + 2} in ${glaze}`;

const generate: HandlerSpec<typeof GenerateImage>["handler"] = async (
  { payload, runId, correlationId: channelId },
  { getState, attachments, log, emit, signal },
) => {
  const upload = (await getState(uploads)).get(
    `${channelId}/${payload.photoId}`,
  );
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
      (candidate) =>
        candidate.file === file || samplePath(candidate.file) === file,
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
  const references = await attachments.write(
    samples.map(({ file }) => ({
      filename: file,
      mediaType: "image/jpeg",
      open: async () => createReadStream(samplePath(file)),
    })),
    signal,
  );
  const pictures = [upload, ...references];
  log(
    [
      `${MODEL} request for chat ${channelId}`,
      ...pictures.map(
        ({ filename, mediaType, size }, index) =>
          `image ${index + 1}: ${filename} (${mediaType}, ${size} bytes)`,
      ),
      `prompt:\n${prompt}`,
    ].join("\n"),
  );
  const rendered = await RenderImage.send({
    model: MODEL,
    prompt,
    images: pictures,
    filename: `${tile.naziv.toLowerCase().replace(/\W+/g, "-")}-${payload.colours.join("-")}`,
  }).finally(() => attachments.remove(references));
  if (rendered.status !== "done" || !rendered.result) {
    throw new Error(
      `The image model returned no picture: ${rendered.reason ?? rendered.status}`,
    );
  }
  const file = rendered.result.image;
  try {
    await SendBotReply.send(
      {
        channelId,
        runId,
        content: `${tile.naziv}, boje ${payload.colours.join(", ")}`,
        attachments: [file],
      },
      { await: false },
    );
  } catch (error) {
    await attachments.remove([file]);
    throw error;
  }
  const visualisation = pendingIn(await getState(visualisations), channelId);
  if (visualisation) {
    const { visualisationId, enquiryId, clientId } = visualisation;
    await emit(
      VisualisationRendered.create({
        visualisationId,
        enquiryId,
        clientId,
        photoId: upload.attachmentId,
        imageId: file.attachmentId,
        at: now(),
      }),
    );
  }
  return { attachmentId: file.attachmentId };
};

export const generateImage = defineHandler({
  trigger: GenerateImage,
  handler: async (command, context) => {
    try {
      return await generate(command, context);
    } catch (error) {
      const { runId, correlationId: channelId } = command;
      const reason =
        error instanceof Refusal ? error.message : VISUALISATION_FAILED;
      const visualisation = pendingIn(
        await context.getState(visualisations),
        channelId,
      );
      if (visualisation) {
        await context.emit(failed(visualisation, reason));
      }
      if (runId !== undefined && !context.signal.aborted) {
        await SendBotReply.send(
          { channelId, runId, content: reason },
          { await: false },
        );
      }
      throw error;
    }
  },
});
