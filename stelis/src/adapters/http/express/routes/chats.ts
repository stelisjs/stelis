import type { Router } from "express";
import { z } from "zod";
import type { ChatService } from "../../../../core/bots/services/chat-service.js";
import { sendChatUpload } from "../../../../core/bots/services/chat-upload.js";
import type { AttachmentStore } from "../../../../core/bots/ports/attachments.js";
import { SendChatMessage } from "../../../../core/system/commands/stelis-commands.js";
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
const messageSide = z.enum(["user", "bot"]);
const chatStatus = z.enum(["idle", "running"]);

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

  router.post("/api/chats/:id/messages", async (req, res) => {
    if (!req.is("multipart/form-data")) {
      throw new HttpError(
        400,
        "invalid_body",
        `Expected a multipart/form-data body; send a text message as ${SendChatMessage.name}.`,
      );
    }
    const service = chatService();
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const threadId = single(req.query.threadId);
    const timeoutMs = waitTimeout(req.query.timeoutMs);
    res.status(202).json(
      await sendChatUpload(
        {
          files: attachmentFiles(),
          log,
          router: reactions,
          botOf: async (chatId) => service.get(chatId).bot,
        },
        req.params.id,
        readMultipart(req, uploads),
        {
          ...(threadId === undefined ? {} : { threadId }),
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

  router.get("/api/chats/:id/attachments/:attachmentId", (req, res, next) => {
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
  });

  router.get("/api/chats/:id/wait", async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const service = chatService();
    const runId = single(req.query.runId);
    const result = await service.wait(req.params.id, {
      after: single(req.query.after),
      from: optionalEnum(messageSide, req.query.from, "from"),
      runId,
      status: optionalEnum(chatStatus, req.query.status, "status"),
      signal: controller.signal,
      timeoutMs: waitTimeout(req.query.timeoutMs),
    });
    if (res.closed) {
      return;
    }
    res.json(
      runId !== undefined && "message" in result
        ? { ...result, message: service.forBot(result.message) }
        : result,
    );
  });

  router.post("/api/chats/:id/say", async (req, res) => {
    const { runId, content } = parseBody(
      sayBody,
      req.body ?? {},
      "{ runId, content }",
    );
    await chatService().say(req.params.id, runId, content);
    res.status(202).json({});
  });

  router.post("/api/chats/:id/activity", (req, res) => {
    const { runId, text } = parseBody(
      activityBody,
      req.body ?? {},
      "{ runId, text? }",
    );
    res.json(chatService().activity(req.params.id, runId, text || undefined));
  });

  router.post("/api/chats/:id/done", async (req, res) => {
    const { runId } = parseBody(doneBody, req.body ?? {}, "{ runId }");
    res.json(
      await chatService().done(req.params.id, runId, (finish) =>
        afterResponse(res, finish),
      ),
    );
  });

  router.post("/api/chats/:id/tools", async (req, res) => {
    const { runId, tool, input } = parseBody(
      toolBody,
      req.body ?? {},
      "{ runId, tool, input }",
    );
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const started = await chatService().runTool(
      req.params.id,
      runId,
      tool,
      input,
      controller.signal,
    );
    if (res.closed) {
      return;
    }
    const pending = "status" in started && started.status === "pending";
    res.status(pending ? 202 : 200).json(started);
  });
}
