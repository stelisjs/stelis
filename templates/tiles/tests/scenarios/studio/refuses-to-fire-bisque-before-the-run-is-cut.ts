import type { Scenario } from "stelisjs/testing";
import { IspeciBiskvit } from "../../../commands/commands.ts";
import { shapeRun } from "../../history.ts";

const serijaId = crypto.randomUUID();

export default {
  description: "refuses to fire bisque before the run is cut",
  given: shapeRun(serijaId, 100),
  when: [IspeciBiskvit.create({ serijaId, ispravnih: 95, skartiranih: 5 })],
  rejected: "Serija has not been cut yet.",
} satisfies Scenario;
