import { Readable } from "node:stream";
import { defineHandler } from "stelisjs";
import { GenerateImage } from "../commands.js";
import { requireApiKey, type OpenRouterOptions } from "../options.js";

const IMAGES = "https://openrouter.ai/api/v1/images";

interface Generation {
  data?: { b64_json?: string; media_type?: string }[];
  error?: { message?: string };
}

export function createGenerateImageHandler(options: OpenRouterOptions) {
  return defineHandler({
    trigger: GenerateImage,
    async handler({ payload }, { attachments, log, signal }) {
      const key = requireApiKey(options);
      if (!attachments) {
        throw new Error("The server has nowhere to store the picture.");
      }
      const references = await Promise.all(
        payload.images.map(async ({ attachmentId, mediaType }) => ({
          type: "image_url",
          image_url: {
            url: `data:${mediaType};base64,${Buffer.from(await attachments.read(attachmentId)).toString("base64")}`,
          },
        })),
      );
      const response = await fetch(IMAGES, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: payload.model,
          prompt: payload.prompt,
          input_references: references,
        }),
      });
      const text = await response.text();
      const body = parse(text);
      if (!response.ok) {
        log(`${payload.model} answered HTTP ${response.status}:\n${text}`);
        const why = body.error?.message ?? response.statusText;
        throw new Error(
          `OpenRouter answered HTTP ${response.status}${why ? `: ${why}` : ""}`,
        );
      }
      const image = body.data?.find((item) => item.b64_json);
      if (!image?.b64_json) {
        log(`${payload.model} answered with no image:\n${text}`);
        throw new Error(`${payload.model} answered with no image.`);
      }
      const bytes = Buffer.from(image.b64_json, "base64");
      const mediaType = image.media_type ?? "image/png";
      const [written] = await attachments.write(
        [
          {
            filename: `${payload.filename}.${mediaType.split("/")[1] ?? "png"}`,
            mediaType,
            open: async () => Readable.from([bytes]),
          },
        ],
        signal,
      );
      return { image: written! };
    },
  });
}

function parse(text: string): Generation {
  try {
    return JSON.parse(text) as Generation;
  } catch {
    return {};
  }
}
