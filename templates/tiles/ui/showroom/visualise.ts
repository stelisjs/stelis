import { OpenChannel, type Attachment } from "stelisjs/events";
import type { StelisClient } from "stelisjs/react";
import { VISUALISER } from "../../events/schema.ts";

async function post<T>(url: string, form: FormData): Promise<T> {
  const response = await fetch(url, { method: "POST", body: form });
  const json = (await response.json()) as T & { error?: { message: string } };
  if (!response.ok) {
    throw new Error(json.error?.message ?? `${response.status}`);
  }
  return json;
}

export async function openRoom(client: StelisClient): Promise<string> {
  const { status, result, reason } = await client.send(
    OpenChannel.create({ bot: VISUALISER }),
  );
  if (status !== "done" || result === undefined) {
    throw new Error(reason ?? status);
  }
  return result["channelId"] as string;
}

export async function upload(server: string, photo: File): Promise<Attachment> {
  const form = new FormData();
  form.append("files", photo);
  const { attachments } = await post<{ attachments: Attachment[] }>(
    `${server}/api/attachments`,
    form,
  );
  return attachments[0]!;
}
