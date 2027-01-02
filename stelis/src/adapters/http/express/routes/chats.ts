import type { Router } from "express";
import { z } from "zod";
import { THREAD_TOOL_NAMES } from "../../../../core/bots/definitions/bot.js";
import type { ChatService } from "../../../../core/bots/services/chat-service.js";
import { sendChatUpload } from "../../../../core/bots/services/chat-upload.js";
import type { AttachmentStore } from "../../../../core/bots/ports/attachments.js";
import { SendChannelMessage } from "../../../../core/system/commands/stelis-commands.js";
import { afterResponse } from "../after-response.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../../web/errors.js";
import { readMultipart } from "../multipart.js";
import {
  optionalEnum,
  parseBody,
  single,
  waitTimeout,
} from "../../web/parse.js";

const sayBody = z.strictObject({
  runId: z.string().min(1),
  content: z.string(),
  done: z.literal(true).optional(),
});
const doneBody = z.strictObject({ runId: z.string().min(1) });
const activityBody = z.strictObject({
  runId: z.string().min(1),
  text: z.string().optional(),
});
const toolBody = z.object({
  runId: z.string().min(1),
  tool: z.string().min(1),
  input: z.unknown(),
});
const channelStatus = z.enum(["idle", "running"]);

export function chatRoutes(
  router: Router,
  { chats, attachments, uploads, log, reactions }: RouteDeps,
): void {
  function chatService(): ChatService {
    if (chats === undefined) {
      throw new HttpError(404, "no_bots", "This server hosts no bots.");
    }
    return chats;
  }

  function attachmentFiles(): AttachmentStore {
    if (attachments === undefined) {
      throw new HttpError(
        404,
        "no_attachments",
        "This server keeps no attachments.",
      );
    }
    return attachments;
  }

  router.post("/api/channels/:id/messages", async (req, res) => {
    if (!req.is("multipart/form-data")) {
      throw new HttpError(
        400,
        "invalid_body",
        `Expected a multipart/form-data body; send a text message as ${SendChannelMessage.name}.`,
      );
    }
    const service = chatService();
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const replyTo = single(req.query.replyTo);
    const timeoutMs = waitTimeout(req.query.timeoutMs);
    res.status(202).json(
      await sendChatUpload(
        {
          files: attachmentFiles(),
          log,
          router: reactions,
          isOpen: async (channelId) => {
            service.get(channelId);
            return true;
          },
        },
        req.params.id,
        readMultipart(req, uploads),
        {
          ...(replyTo === undefined ? {} : { replyTo }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(timeoutMs),
          ]),
        },
      ),
    );
  });

  router.post("/api/attachments", async (req, res) => {
    if (!req.is("multipart/form-data")) {
      throw new HttpError(
        400,
        "invalid_body",
        "Expected a multipart/form-data body of files.",
      );
    }
    const attachments = await chatService().upload(
      readMultipart(req, uploads).files,
    );
    res.status(201).json({ attachments });
  });

  router.get(
    "/api/channels/:id/attachments/:attachmentId",
    (req, res, next) => {
      const attachment = chatService().attachment(
        req.params.id,
        req.params.attachmentId,
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", attachment.mediaType);
      res.download(
        attachment.path,
        attachment.filename,
        { dotfiles: "allow" },
        (error) => {
          if (error) {
            next(
              (error as NodeJS.ErrnoException).code === "ENOENT"
                ? new HttpError(
                    404,
                    "unknown_attachment",
                    "Attachment file is missing.",
                  )
                : error,
            );
          }
        },
      );
    },
  );

  router.get("/api/channels/:id/wait", async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const result = await chatService().wait(req.params.id, {
      after: single(req.query.after),
      authorId: single(req.query.authorId),
      status: optionalEnum(channelStatus, req.query.status, "status"),
      signal: controller.signal,
      timeoutMs: waitTimeout(req.query.timeoutMs),
    });
    if (res.closed) {
      return;
    }
    res.json(result);
  });

  router.post("/api/channels/:id/say", async (req, res) => {
    const { runId, content, done } = parseBody(
      sayBody,
      req.body ?? {},
      "{ runId, content, done? }",
    );
    await chatService().reply(runId, content, done);
    res.status(202).json({});
  });

  router.post("/api/channels/:id/activity", (req, res) => {
    const { runId, text } = parseBody(
      activityBody,
      req.body ?? {},
      "{ runId, text? }",
    );
    res.json(chatService().activity(runId, text || undefined));
  });

  router.post("/api/channels/:id/done", async (req, res) => {
    const { runId } = parseBody(doneBody, req.body ?? {}, "{ runId }");
    res.json(
      await chatService().done(runId, (finish) => afterResponse(res, finish)),
    );
  });

  router.post("/api/channels/:id/tools", async (req, res) => {
    const { runId, tool, input } = parseBody(
      toolBody,
      req.body ?? {},
      "{ runId, tool, input }",
    );
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const threadTool = THREAD_TOOL_NAMES.find((name) => name === tool);
    const started = await (threadTool === undefined
      ? chatService().runTool(runId, tool, input, controller.signal)
      : chatService().runThreadTool(
          runId,
          threadTool,
          input,
          controller.signal,
        ));
    if (res.closed) {
      return;
    }
    const pending = "status" in started && started.status === "pending";
    res.status(pending ? 202 : 200).json(started);
  });
}
