import type { Attachment } from "../../core/bots/definitions/attachment.js";
import type { ApiClient } from "./client.js";

export interface AttachmentUpload {
  bytes: Uint8Array;
  filename: string;
  mediaType: string;
}

export class ApiAttachments {
  readonly #client: ApiClient;

  constructor(client: ApiClient) {
    this.#client = client;
  }

  read(attachmentId: string): Promise<Uint8Array> {
    return this.#client.bytes(
      `/attachments/${encodeURIComponent(attachmentId)}`,
    );
  }

  async upload(files: readonly AttachmentUpload[]): Promise<Attachment[]> {
    const form = new FormData();
    for (const { bytes, filename, mediaType } of files) {
      form.append(
        "files",
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mediaType }),
        filename,
      );
    }
    const { attachments } = await this.#client.postForm<{
      attachments: Attachment[];
    }>("/attachments", form);
    return attachments;
  }
}
