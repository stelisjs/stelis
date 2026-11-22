import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { PrihvatiPonudu } from "../../../commands/commands.ts";
import { sales } from "../../../projections/sales.ts";
import { newOrder, sentQuote, terms } from "../../history.ts";

const order = newOrder();

export default {
  description: "places the order the client accepts",
  given: sentQuote(order),
  when: [PrihvatiPonudu.create({ ponudaId: order.ponudaId })],
  expectProjection: [
    sales,
    {
      upiti: { [order.upitId]: { ponudaId: order.ponudaId } },
      ponude: {
        [order.ponudaId]: {
          status: "prihvacena",
          narudzbaId: expect.any(String),
          ...terms,
        },
      },
    },
  ],
} satisfies Scenario;
