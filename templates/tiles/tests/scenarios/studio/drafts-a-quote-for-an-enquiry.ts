import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { SastaviPonudu } from "../../../commands/commands.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";
import { enquiry, newOrder } from "../../history.ts";

const order = newOrder();

export default {
  description: "drafts a quote for an enquiry",
  given: enquiry(order),
  when: [
    Navigate.create({
      location: { view: "enquiries", enquiryId: order.upitId },
    }),
    SastaviPonudu.create({
      upitId: order.upitId,
      komada: 143,
      ukupno: 660,
      rokIzradeDana: 45,
      poruka: "Dear Anna",
    }),
  ],
  expectUiState: {
    location: { view: "enquiries", enquiryId: order.upitId },
    sales: { upiti: { [order.upitId]: { ponudaId: expect.any(String) } } },
  },
} satisfies Scenario<State>;
