import {
  defineHandler,
  type AttachmentWriter,
  type HandlerContext,
} from "stelisjs";
import type { API } from "@discordjs/core";
import type { z } from "zod";
import { FetchMissedMessages } from "../commands.js";
import { MessageImportFailed, MissedMessagesReceived } from "../events.js";
import { AttachmentImportError, downloadAttachments } from "../attachments.js";
import { fetchChannelMessages } from "../channel-messages.js";
import { authenticate, type DiscordOptions } from "../options.js";
import { latestMessageIds, recordedMessageIds } from "../received.js";
import type { importPayload, receivedPayload } from "../schemas.js";

const PAGE_SIZE = 100;

type Received = z.infer<typeof receivedPayload>;

export function createFetchMissedMessagesHandler(
  api: API,
  options: DiscordOptions,
) {
  return defineHandler({
    trigger: FetchMissedMessages,
    async handler({ payload }, context) {
      const lastRead = await context.getState(latestMessageIds, {
        until: { position: payload.since },
      });
      if (lastRead.size === 0) {
        return;
      }
      authenticate(api.rest, options);

      for (const [channelId, after] of lastRead) {
        const missed = await fetchMissed(
          channelId,
          after,
          context,
          api,
          options,
        );
        if (missed?.length) {
          await context.emit(
            MissedMessagesReceived.create(batch(channelId, missed)),
          );
        }
      }
    },
  });
}

async function fetchMissed(
  channelId: string,
  after: string,
  context: HandlerContext,
  api: API,
  options: DiscordOptions,
): Promise<Received[] | undefined> {
  const messages: Received[] = [];
  try {
    const fetched = await fetchSince(api, channelId, after, context.signal);
    const recorded = await context.getState(recordedMessageIds);
    const fromPeople = fetched.filter(
      (message) => !message.authorIsBot && !recorded.has(message.messageId),
    );
    for (const message of fromPeople) {
      const downloaded = await withAttachments(message, context, api, options);
      if (downloaded) {
        messages.push(downloaded);
      }
    }
    return messages;
  } catch (error) {
    await discard(context.attachments, messages);
    context.signal.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `Discord missed messages in channel ${channelId} were not fetched: ${reason}`,
    );
    return undefined;
  }
}

async function fetchSince(
  api: API,
  channelId: string,
  after: string,
  signal: AbortSignal,
): Promise<z.infer<typeof importPayload>[]> {
  const page = await fetchChannelMessages(
    api,
    channelId,
    { after, limit: PAGE_SIZE },
    signal,
  );
  if (page.length < PAGE_SIZE) {
    return page;
  }
  return [
    ...page,
    ...(await fetchSince(api, channelId, page.at(-1)!.messageId, signal)),
  ];
}

async function withAttachments(
  { remoteAttachments, ...message }: z.infer<typeof importPayload>,
  context: HandlerContext,
  api: API,
  options: DiscordOptions,
): Promise<Received | undefined> {
  if (!remoteAttachments?.length) {
    return message;
  }
  const store = context.attachments;
  if (!store) {
    throw new Error("Discord attachment imports require an attachment store.");
  }
  try {
    const attachments = await downloadAttachments(
      { ...message, remoteAttachments },
      store,
      context,
      api,
      options,
    );
    return { ...message, attachments };
  } catch (error) {
    context.signal.throwIfAborted();
    if (!(error instanceof AttachmentImportError)) {
      throw error;
    }
    await context.emit(
      MessageImportFailed.create({
        messageId: message.messageId,
        channelId: message.channelId,
        attachmentId: error.attachmentId,
        reason: error.reason,
      }),
    );
    return undefined;
  }
}

function batch(channelId: string, messages: Received[]) {
  const attachments = messages.flatMap((message) => message.attachments ?? []);
  return {
    channelId,
    messages,
    content: messages
      .map((message) => `[${message.timestamp}] ${message.content}`)
      .join("\n\n"),
    ...(attachments.length ? { attachments } : {}),
  };
}

async function discard(
  store: AttachmentWriter | undefined,
  messages: readonly Received[],
): Promise<void> {
  const attachments = messages.flatMap((message) => message.attachments ?? []);
  if (store && attachments.length) {
    await store.remove(attachments);
  }
}
