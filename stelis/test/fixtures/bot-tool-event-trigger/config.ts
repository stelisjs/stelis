import { z } from "zod";
import {
  local,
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
  botTemplates: [
    {
      name: "helper",
      configurable: {},
      newSession: "true",
      // @ts-expect-error A process manager is not a tool.
      mcpTools: [onTick],
    },
  ],
} satisfies StelisConfig;
