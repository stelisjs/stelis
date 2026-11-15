import { z } from "zod";

export const attachmentSchema = z.object({
  attachmentId: z.uuid(),
  filename: z.string().min(1).max(255),
  mediaType: z.string(),
  size: z.number().int().nonnegative(),
});

export type Attachment = z.infer<typeof attachmentSchema>;
export const botAttachmentSchema = z.object({
  attachmentId: z.uuid(),
  filename: z.string().min(1).max(255),
  mediaType: z.string(),
  size: z.number().int().nonnegative(),
  path: z.string(),
  url: z.string(),
});
export type BotAttachment = z.infer<typeof botAttachmentSchema>;

export interface UploadOptions {
  dir?: string;
  maxFileSize?: number;
  maxFiles?: number;
}

export const DEFAULT_UPLOADS: Required<UploadOptions> = {
  dir: ".stelis/uploads",
  maxFileSize: 25 * 1024 * 1024,
  maxFiles: 5,
};

export function parseAttachments(
  command: { id: string; type: string; payload: { attachments?: unknown } },
  warn: (message: string) => void,
): Attachment[] | undefined {
  const { attachments } = command.payload;
  if (attachments === undefined) {
    return undefined;
  }
  const parsed = attachmentSchema.array().safeParse(attachments);
  if (!parsed.success) {
    warn(`${command.type} ${command.id} has invalid attachments; delivering text only.`);
    return undefined;
  }
  return parsed.data;
}
