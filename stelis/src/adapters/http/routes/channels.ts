import type { Router } from "express";
import type { ChatService } from "../../../core/bots/chat-service.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import { single } from "../parse.js";

export function channelRoutes(router: Router, { chats }: RouteDeps): void {
  function chatService(): ChatService {
    if (chats === undefined) {
      throw new HttpError(404, "no_bots", "This server hosts no bots.");
    }
    return chats;
  }

  router.get("/api/channels", (_req, res) => {
    res.json({ channels: chats?.channels() ?? [] });
  });

  router.get("/api/channels/:id", (req, res) => {
    res.json(chatService().channel(req.params.id));
  });

  router.get("/api/channels/:id/messages", (req, res) => {
    res.json({
      messages: chatService().channelMessages(req.params.id, single(req.query.after)),
    });
  });
}
