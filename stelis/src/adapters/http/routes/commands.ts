import type { Router } from "express";
import type { CommandReceipt } from "../../../core/events/command.js";
import { externalCommand, sendExternal } from "../../../core/events/external-append.js";
import { sendAndAwait } from "../../../core/events/send-command.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import {
  awaitFlag,
  DEFAULT_ORIGIN,
  EXTERNAL_ENTRY_SHAPE,
  externalEntryBody,
  parseBody,
  waitTimeout,
} from "../parse.js";

export function commandRoutes(router: Router, { log, reactions }: RouteDeps): void {
  router.get("/api/commands", (_req, res) => {
    res.json({ commands: reactions?.inFlight() ?? [] });
  });

  router.post("/api/commands", async (req, res) => {
    const body: unknown = req.body;
    if (Array.isArray(body)) {
      throw new HttpError(
        400,
        "invalid_body",
        `Expected one ${EXTERNAL_ENTRY_SHAPE}, not an array.`,
      );
    }
    const awaited = awaitFlag(req.query.await);
    const timeoutMs =
      req.query.timeoutMs === undefined ? undefined : waitTimeout(req.query.timeoutMs);
    const entry = parseBody(externalEntryBody, body, EXTERNAL_ENTRY_SHAPE);
    if (!awaited) {
      const command = await sendExternal(log, entry, DEFAULT_ORIGIN);
      const receipt: CommandReceipt = {
        command,
        handled: reactions?.handles(command.type) ?? false,
      };
      res.json(receipt);
      return;
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const { command, metadata } = externalCommand(log, entry, DEFAULT_ORIGIN);
    const signal =
      timeoutMs === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
    const outcome = await sendAndAwait(log, reactions, command, metadata, signal);
    if (res.closed) {
      return;
    }
    res.status(outcome.status === "pending" ? 202 : 200).json(outcome);
  });

  router.post("/api/commands/:type", async (req, res) => {
    const entry = { type: req.params.type, payload: req.body ?? {} };
    res.json(await sendExternal(log, entry, DEFAULT_ORIGIN));
  });

  router.post("/api/runs/:runId/commands/:type", async (req, res) => {
    const entry = { type: req.params.type, payload: req.body ?? {}, runId: req.params.runId };
    res.json(await sendExternal(log, entry, DEFAULT_ORIGIN));
  });
}
