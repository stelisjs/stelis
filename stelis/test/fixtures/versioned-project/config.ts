import { z } from "zod";
import {
  event,
  type StelisConfig,
  type Upcaster,
  chatHandlers,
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
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { VisualisationRequested },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
  ],
} satisfies StelisConfig;
