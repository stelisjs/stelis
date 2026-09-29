import { defineHandler, type Attachment } from "stelisjs";
import type { API } from "@discordjs/core";
import { ImportMessage } from "../commands.js";
import { MessageImportFailed, MessageReceived } from "../events.js";
import { AttachmentImportError, downloadAttachments } from "../attachments.js";
import type { DiscordOptions } from "../options.js";

export function createImportMessageHandler(api: API, options: DiscordOptions) {
  return defineHandler({
    trigger: ImportMessage,
    async handler({ payload }, context) {
      const { fold, emit, signal } = context;
      const seen = await fold(
        (found, event) =>
          found || (MessageReceived.is(event) && event.payload.messageId === payload.messageId),
        false,
        { types: [MessageReceived] },
      );
      signal.throwIfAborted();
      if (seen) return { received: false };
      const { remoteAttachments, ...message } = payload;
      const store = context.attachments;
      let attachments: Attachment[] | undefined;
      if (remoteAttachments?.length) {
        if (!store)
          throw new Error(
            "Discord attachment imports require an attachment store on the workflow router.",
          );
        try {
          attachments = await downloadAttachments(payload, store, context, api, options);
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof AttachmentImportError)) throw error;
          await emit(
            MessageImportFailed.create({
              messageId: payload.messageId,
              channelId: payload.channelId,
              attachmentId: error.attachmentId,
              reason: error.reason,
            }),
          );
          return { received: false, failed: true };
        }
      }
      try {
        signal.throwIfAborted();
        await emit(MessageReceived.create({ ...message, ...(attachments ? { attachments } : {}) }));
      } catch (error) {
        if (store && attachments) await store.remove(attachments);
        throw error;
      }
      return { received: true };
    },
  });
}
