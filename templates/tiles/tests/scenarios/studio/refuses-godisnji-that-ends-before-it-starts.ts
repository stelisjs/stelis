import type { Scenario } from "stelisjs/testing";
import { OdobriGodisnji } from "../../../commands/commands.ts";

export default {
  description: "refuses godišnji that ends before it starts",
  when: [
    OdobriGodisnji.create({
      zaposlenik: "Lorena",
      od: "2026-10-09",
      do: "2026-10-07",
    }),
  ],
  rejected: "Godisnji ends before it starts.",
} satisfies Scenario;
