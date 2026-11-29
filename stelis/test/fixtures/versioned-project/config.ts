import { z } from "zod";
import {
  local,
  event,
  type StelisConfig,
  type Upcaster,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const upcasters: Record<string, Record<number, Upcaster>> = {
  present: { 1: ({ orderId, ...rest }) => ({ ...rest, enquiryId: orderId }) },
  missing: {},
  broken: { 1: (payload) => payload },
};

const VisualisationRequested = event(
  "VisualisationRequested",
  z.object({ enquiryId: z.string(), size: z.number() }),
  { version: 2, upcast: upcasters[process.env.UPCASTERS ?? "present"] },
);

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { VisualisationRequested },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
  ],
} satisfies StelisConfig;
