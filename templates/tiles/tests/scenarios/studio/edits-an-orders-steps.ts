import type { Scenario } from "stelisjs/testing";
import { DEFAULT_PLAN_SETTINGS } from "../../../ui/studio/productionMock.ts";
import type { State } from "../../../ui/studio/state.ts";
import { ChangePlanSettings, Navigate } from "../../../ui/studio/ui.ts";

export default {
  description: "edits an order's steps",
  when: [
    Navigate.create({ location: { view: "plan" } }),
    ChangePlanSettings.create({
      settings: {
        ...DEFAULT_PLAN_SETTINGS,
        orders: { kovac: { days: { dry: 3 } } },
      },
    }),
  ],
  expectUiState: { planSettings: { orders: { kovac: { days: { dry: 3 } } } } },
} satisfies Scenario<State>;
