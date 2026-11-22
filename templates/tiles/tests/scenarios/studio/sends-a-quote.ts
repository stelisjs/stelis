import type { Scenario } from "stelisjs/testing";
import { PosaljiPonudu } from "../../../commands/commands.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";
import { draftedQuote, newOrder, terms } from "../../history.ts";

const order = newOrder();

export default {
  description: "sends a quote",
  given: draftedQuote(order),
  when: [
    Navigate.create({
      location: { view: "enquiries", enquiryId: order.upitId },
    }),
    PosaljiPonudu.create({ ponudaId: order.ponudaId }),
  ],
  expectUiState: {
    sales: {
      ponude: { [order.ponudaId]: { status: "poslana", komada: terms.komada } },
    },
  },
} satisfies Scenario<State>;
