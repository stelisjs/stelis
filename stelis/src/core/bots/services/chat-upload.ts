import type { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  sendAndAwait,
  type CommandRouter,
} from "../../eventsourcing/services/send-command.js";
import { SendChannelMessage } from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageRefused,
  UnknownChannel,
  UploadRefused,
} from "../errors/bot-errors.js";
import type { AttachmentStore } from "../ports/attachments.js";
import type { ChatUpload } from "./chat-service.js";

export interface ChatUploadDeps {
  files: Pick<AttachmentStore, "write" | "remove">;
  log: EventLog;
  router?: CommandRouter;
  isOpen(channelId: string): Promise<boolean>;
}

export type ChatUploadAnswer =
  | { messageId: string }
  | { commandId: string; status: "pending" };

export async function sendChatUpload(
  deps: ChatUploadDeps,
  channelId: string,
  upload: ChatUpload,
  options: { threadId?: string; signal: AbortSignal },
): Promise<ChatUploadAnswer> {
  if (!(await deps.isOpen(channelId))) {
    throw new UnknownChannel(channelId);
  }
  const attachments = await deps.files.write(upload.files);
  let outcome;
  try {
    if (attachments.length === 0) {
      throw new UploadRefused("Attach at least one file.");
    }
    outcome = await sendAndAwait(
      deps.log,
      deps.router,
      SendChannelMessage.create({
        channelId,
        content: upload.content,
        ...(options.threadId === undefined
          ? {}
          : { threadId: options.threadId }),
        attachments,
      }),
      { origin: "api", correlationId: channelId },
      options.signal,
    );
  } catch (err) {
    await deps.files.remove(attachments);
    throw err;
  }
  switch (outcome.status) {
    case "done":
      return { messageId: String(outcome.result?.["messageId"]) };
    case "pending":
      return { commandId: outcome.command.id, status: "pending" };
    case "rejected":
      await deps.files.remove(attachments);
      throw new ChannelMessageRefused(
        outcome.reason ?? "The message was refused.",
      );
    case "failed":
      throw new ChannelMessageRefused(outcome.reason ?? "The message failed.");
  }
}
