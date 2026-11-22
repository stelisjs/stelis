import type { Scenario } from "stelisjs/testing";
import { IspeciBiskvit } from "../../../commands/commands.ts";
import { cutRun } from "../../history.ts";

const serijaId = crypto.randomUUID();

export default {
  description: "refuses a bisque firing that does not account for every piece",
  given: cutRun(serijaId, 100),
  when: [IspeciBiskvit.create({ serijaId, ispravnih: 90, skartiranih: 5 })],
  rejected:
    "Serija has 100 pieces; ispravnih and skartiranih must add up to that.",
} satisfies Scenario;
