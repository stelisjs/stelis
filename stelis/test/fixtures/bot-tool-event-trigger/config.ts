import { z } from "zod";
import {
  local,
  defineBot,
  defineProcessManager,
  event,
  type StelisConfig,
} from "stelisjs";

const Ticked = event("Ticked", z.object({}));
const onTick = defineProcessManager({ trigger: Ticked, async handler() {} });

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Ticked },
  processManagers: { onTick },
  bots: [
    defineBot({
      id: "helper",
      name: "helper",
      newSession: "true",
      // @ts-expect-error A process manager is not a tool.
      mcpTools: [onTick],
    }),
  ],
} satisfies StelisConfig;
