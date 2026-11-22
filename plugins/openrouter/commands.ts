import { attachmentSchema, command } from "stelisjs/events";
import { z } from "zod";

export const GenerateImage = command(
  "openrouter.GenerateImage",
  z.object({
    model: z
      .string()
      .min(1)
      .describe("An OpenRouter image model, such as meta/muse-image."),
    prompt: z.string().min(1),
    images: z
      .array(attachmentSchema)
      .default([])
      .describe("Reference images, in prompt order."),
    filename: z
      .string()
      .min(1)
      .max(200)
      .default("image")
      .describe(
        "The picture's file name; the extension follows its media type.",
      ),
  }),
  { result: z.object({ image: attachmentSchema }) },
);
