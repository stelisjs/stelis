import type { Scenario } from "stelisjs/testing";
import { ShowImage, TurnPage } from "../../commands/commands.ts";
import type { State } from "../../ui/cookbook/state.ts";

export default {
  description: "shows a page's first image again after a page turn",
  when: [ShowImage.create({ index: 2 }), TurnPage.create({ page: 1 })],
  expectUiState: { image: 0, page: 1 },
} satisfies Scenario<State>;
