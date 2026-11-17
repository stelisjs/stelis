import type { Scenario } from "stelisjs/testing";
import { ZaprimiZalihu } from "../../../commands/commands.ts";
import { clayId } from "../../../seedData.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";

export default {
  description: "receives stock",
  when: [
    Navigate.create({ location: { view: "inventory" } }),
    ZaprimiZalihu.create({ materijalId: clayId, kolicina: 60 }),
  ],
  expectUiState: { catalogue: { materijali: { [clayId]: { naStanju: 300 } } } },
} satisfies Scenario<State>;
