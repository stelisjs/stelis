import type { Scenario } from "stelisjs/testing";
import { ChooseLanguage } from "../../commands/commands.ts";
import type { State } from "../../ui/cookbook/state.ts";

export default {
  description: "changes the cookbook's language",
  when: [ChooseLanguage.create({ language: "hr" })],
  expectUiState: {
    book: { language: "hr" },
    savingLanguage: false,
    languageFailed: false,
  },
} satisfies Scenario<State>;
