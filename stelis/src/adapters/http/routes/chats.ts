import type { Router } from "express";
import { z } from "zod";
import type { ChatService } from "../../../core/bots/chat-service.js";
import { afterResponse } from "../after-response.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import { readMultipart } from "../multipart.js";
import { optionalEnum, parseBody, single, waitTimeout } from "../parse.js";

const chatMessageBody = z.object({ content: z.string() });
const sayBody = z.strictObject({ runId: z.string().min(1), content: z.string() });
const doneBody = z.strictObject({ runId: z.string().min(1) });
const activityBody = z.strictObject({ runId: z.string().min(1), text: z.string().optional() });
const toolStartedBody = z.strictObject({
  runId: z.string().min(1),
  callId: z.string().min(1),
  tool: z.string().min(1),
  summary: z.string(),
  input: z.record(z.string(), z.unknown()).optional(),
});
const toolFinishedBody = z.strictObject({
  runId: z.string().min(1),
  output: z.string().optional(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
});
const toolBody = z.object({
  runId: z.string().min(1),
  tool: z.string().min(1),
  input: z.unknown(),
});
const messageSide = z.enum(["user", "bot"]);
const chatStatus = z.enum(["idle", "running"]);

export function chatRoutes(router: Router, { chats, uploads }: RouteDeps): void {
  function chatService(): ChatService {
    if (chats === undefined) throw new HttpError(404, "no_bots", "This server hosts no bots.");
    return chats;
  }

  router.get("/api/bots", (_req, res) => {
    res.json({
      bots: (chats?.bots() ?? []).map((bot) => ({
        id: bot.id,
        name: bot.name,
        tools: bot.mcpTools.map((tool) => tool.name),
        ...chats?.dynamicBotInstance(bot.id),
        settings: chats?.botSettings(bot.id),
      })),
    });
  });

  router.get("/api/dynamic-bot-templates", (_req, res) => {
    res.json({ templates: chats?.dynamicBotTemplates() ?? [] });
  });

  router.post("/api/bots/preview", async (req, res) => {
    res.json(
      await chatService().previewDynamicBot(req.body, `http://localhost:${req.socket.localPort}`),
    );
  });

  router.post("/api/bots", async (req, res) => {
    res.status(201).json(await chatService().createDynamicBot(req.body));
  });

  router.put("/api/bots/:bot", async (req, res) => {
    res.json(await chatService().updateDynamicBot(req.params.bot, req.body));
  });

  router.put("/api/bots/:bot/settings", async (req, res) => {
    res.json(await chatService().updateBotSettings(req.params.bot, req.body));
  });

  router.post("/api/bots/:bot/chats", async (req, res) => {
    res.status(201).json(await chatService().open(req.params.bot));
  });

  router.get("/api/chats", (req, res) => {
    res.json({ chats: chats?.list(single(req.query.bot)) ?? [] });
  });

  router.get("/api/chats/:id", (req, res) => {
    res.json(chatService().get(req.params.id));
  });

  router.get("/api/chats/:id/messages", (req, res) => {
    const from = optionalEnum(messageSide, req.query.from, "from");
    res.json({ messages: chatService().messages(req.params.id, single(req.query.after), from) });
  });

  router.post("/api/chats/:id/messages", async (req, res) => {
    const service = chatService();
    if (!req.is("multipart/form-data")) {
      const { content } = parseBody(chatMessageBody, req.body ?? {}, "{ content }");
      res.status(202).json(await service.receive(req.params.id, content));
      return;
    }
    res.status(202).json(await service.receiveUpload(req.params.id, readMultipart(req, uploads)));
  });

  router.get("/api/chats/:id/attachments/:attachmentId", (req, res, next) => {
    const attachment = chatService().attachment(req.params.id, req.params.attachmentId);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.mediaType);
    res.download(attachment.path, attachment.filename, { dotfiles: "allow" }, (error) => {
      if (error)
        next(
          (error as NodeJS.ErrnoException).code === "ENOENT"
            ? new HttpError(404, "unknown_attachment", "Attachment file is missing.")
            : error,
        );
    });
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
    if (res.closed) return;
    res.json(
      runId !== undefined && "message" in result
        ? { ...result, message: service.forBot(result.message) }
        : result,
    );
  });

  router.post("/api/chats/:id/stop", (req, res) => {
    res.status(202).json(chatService().stopChat(req.params.id));
  });

  router.post("/api/chats/:id/say", async (req, res) => {
    const { runId, content } = parseBody(sayBody, req.body ?? {}, "{ runId, content }");
    await chatService().say(req.params.id, runId, content);
    res.status(202).json({});
  });

  router.post("/api/chats/:id/activity", (req, res) => {
    const { runId, text } = parseBody(activityBody, req.body ?? {}, "{ runId, text? }");
    res.json(chatService().activity(req.params.id, runId, text || undefined));
  });

  router.post("/api/chats/:id/tool-calls", async (req, res) => {
    const { runId, ...call } = parseBody(
      toolStartedBody,
      req.body ?? {},
      "{ runId, callId, tool, summary, input? }",
    );
    await chatService().toolStarted(req.params.id, runId, call);
    res.status(202).json({});
  });

  router.post("/api/chats/:id/tool-calls/:callId/finished", async (req, res) => {
    const { runId, ...result } = parseBody(
      toolFinishedBody,
      req.body ?? {},
      "{ runId, output?, error?, durationMs? }",
    );
    await chatService().toolFinished(req.params.id, runId, req.params.callId, result);
    res.status(202).json({});
  });

  router.post("/api/chats/:id/done", async (req, res) => {
    const { runId } = parseBody(doneBody, req.body ?? {}, "{ runId }");
    res.json(
      await chatService().done(req.params.id, runId, (finish) => afterResponse(res, finish)),
    );
  });

  router.post("/api/chats/:id/tools", async (req, res) => {
    const { runId, tool, input } = parseBody(toolBody, req.body ?? {}, "{ runId, tool, input }");
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const started = await chatService().runTool(
      req.params.id,
      runId,
      tool,
      input,
      controller.signal,
    );
    if (res.closed) return;
    res.status("workflowId" in started || started.status === "pending" ? 202 : 200).json(started);
  });
}
