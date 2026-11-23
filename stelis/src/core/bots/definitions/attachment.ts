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

export function isAttachmentId(name: string): boolean {
  return attachmentSchema.shape.attachmentId.safeParse(name).success;
}

export function sanitizeFilename(filename = ""): string {
  const name = filename.replace(/\\/g, "/").split("/").at(-1) ?? "";
  return (
    name
      // oxlint-disable-next-line no-control-regex
      .replace(/[\x00-\x1f\x7f]/g, "")
      .slice(0, 255)
      .replace(/[\uD800-\uDBFF]$/, "") || "attachment"
  );
}

export function sanitizeMediaType(mediaType: string): string {
  const token = "[!#$%&'*+.^_`|~0-9a-z-]+";
  return new RegExp(`^${token}/${token}$`, "i").test(mediaType)
    ? mediaType.toLowerCase()
    : "application/octet-stream";
}
