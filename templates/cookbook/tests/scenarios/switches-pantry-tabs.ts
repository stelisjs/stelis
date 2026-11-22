import type { Scenario } from "stelisjs/testing";
import {
  ChoosePantryTab,
  ClosePanel,
  OpenPantry,
} from "../../commands/commands.ts";
import { PantryUpdated } from "../../events/events.ts";
import type { State } from "../../ui/cookbook/state.ts";

export default {
  description: "switches pantry tabs and closes the pantry",
  given: [
    PantryUpdated.create({
      items: [
        {
          id: "flour",
          name: { en: "Flour" },
          quantity: "1 kg",
          stock: "plenty",
          location: "pantry",
        },
        {
          id: "milk",
          name: { en: "Milk" },
          quantity: "1 l",
          stock: "low",
          location: "fridge",
        },
      ],
    }),
  ],
  when: [
    OpenPantry.create({ tab: "pantry" }),
    ChoosePantryTab.create({ tab: "index" }),
    ClosePanel.create({}),
  ],
  expectUiState: { panel: undefined, pantryTab: "index" },
} satisfies Scenario<State>;
