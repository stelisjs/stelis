import { z } from "zod";

// Only portable metadata belongs in the Log. Local paths are added for bots.
export const attachmentSchema = z.object({
  attachmentId: z.uuid(),
  filename: z.string().min(1).max(255),
  mediaType: z.string(),
  size: z.number().int().nonnegative(),
});

export type Attachment = z.infer<typeof attachmentSchema>;
export const botAttachmentSchema = attachmentSchema.extend({ path: z.string(), url: z.string() });
export type BotAttachment = z.infer<typeof botAttachmentSchema>;
