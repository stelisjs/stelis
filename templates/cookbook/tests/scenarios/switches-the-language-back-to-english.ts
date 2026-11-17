import type { Scenario } from "stelisjs/testing";
import { ChangeLanguage } from "../../commands/commands.ts";
import { LanguageChanged } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";

export default {
  description: "switches the saved language back to English",
  given: [LanguageChanged.create({ language: "hr" })],
  when: [ChangeLanguage.create({ language: "en" })],
  expectProjection: [cookbookProjection, { language: "en" }],
} satisfies Scenario;
