import type { Scenario } from "stelisjs/testing";
import { OdobriGodisnji } from "../../../commands/commands.ts";

const week = { zaposlenik: "Lorena", od: "2026-10-07", do: "2026-10-09" };

export default {
  description: "approves godišnji and refuses another that overlaps it",
  when: [
    OdobriGodisnji.create(week),
    OdobriGodisnji.create({ ...week, od: "2026-10-09", do: "2026-10-12" }),
  ],
  rejected: "Lorena is already on godisnji then.",
} satisfies Scenario;
