import type { Scenario } from "stelisjs/testing";
import { PosaljiPonudu } from "../../../commands/commands.ts";
import { newOrder, placedOrder } from "../../history.ts";

const order = newOrder();

export default {
  description: "refuses to send a quote the client accepted",
  given: placedOrder(order),
  when: [PosaljiPonudu.create({ ponudaId: order.ponudaId })],
  rejected: "Ponuda must be nacrt, but it is prihvacena.",
} satisfies Scenario;
