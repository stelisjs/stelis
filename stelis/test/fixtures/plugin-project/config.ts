import { local, event, type StelisConfig } from "stelisjs";
import discord from "stelisjs/plugins/discord";
import { z } from "zod";

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {
    MessageReceived: event("MessageReceived", z.object({ text: z.string() })),
  },
  plugins: [discord],
} satisfies StelisConfig;
