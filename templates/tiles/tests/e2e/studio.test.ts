import { describe, expect, test } from "vitest";
import { dispatch, emit, expectPage } from "stelisjs/testing";
import {
  AddNote,
  DraftQuote,
  ReceiveStock,
  RecordFiring,
  ScheduleBatch,
  SendQuote,
  ShipOrder,
} from "../../commands/commands.ts";
import {
  CustomerRegistered,
  EnquiryReceived,
  OrderPlaced,
  QuoteAccepted,
  QuoteDrafted,
  QuoteSent,
} from "../../events/events.ts";
import { arabesqueId, clayId } from "../../seedData.ts";
import type { State } from "../../ui/studio/state.ts";
import { Navigate } from "../../ui/studio/ui.ts";

const anna = { name: "Anna Keller", email: "anna@example.com" };

async function enquiry() {
  const customerId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  await emit(CustomerRegistered, { customerId, ...anna });
  await emit(EnquiryReceived, {
    enquiryId,
    customerId,
    tileId: arabesqueId,
    areaSqm: 2,
    colours: ["004"],
    finish: "sjaj",
    mesh: false,
    message: "For a kitchen splashback.",
    at: new Date().toISOString(),
  });
  return { customerId, enquiryId };
}

describe("the studio", () => {
  test("drafts a quote for an enquiry and sends it", async () => {
    const { enquiryId } = await enquiry();
    await dispatch(Navigate, { location: { view: "enquiries", enquiryId } });
    await expectPage<State>({ location: { view: "enquiries", enquiryId } });

    const { quoteId } = await dispatch(DraftQuote, {
      enquiryId,
      pieces: 143,
      total: 660,
      leadTimeDays: 45,
      message: "Dear Anna",
    });
    await expectPage<State>({
      sales: {
        enquiries: { [enquiryId]: { quoteId } },
        quotes: { [quoteId]: { status: "draft", pieces: 143 } },
      },
    });

    await dispatch(SendQuote, { quoteId });
    await expectPage<State>({
      sales: { quotes: { [quoteId]: { status: "sent" } } },
    });
  });

  test("keeps notes on a client", async () => {
    const { customerId } = await enquiry();
    await dispatch(Navigate, { location: { view: "clients", customerId } });
    await dispatch(AddNote, { customerId, text: "Prefers matte glazes." });
    await expectPage<State>({
      clients: { notes: [{ customerId, text: "Prefers matte glazes." }] },
    });
  });

  test("fires an order through the kiln and ships it", async () => {
    const { customerId, enquiryId } = await enquiry();
    const quoteId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const at = new Date().toISOString();
    await emit(QuoteDrafted, {
      quoteId,
      enquiryId,
      pieces: 100,
      total: 400,
      leadTimeDays: 30,
      message: "Dear Anna",
    });
    await emit(QuoteSent, { quoteId, at });
    await emit(QuoteAccepted, { quoteId, at });
    await emit(OrderPlaced, {
      orderId,
      quoteId,
      customerId,
      tileId: arabesqueId,
      colours: ["004"],
      finish: "sjaj",
      pieces: 100,
      at,
    });

    await dispatch(Navigate, { location: { view: "production" } });
    const { batchId } = await dispatch(ScheduleBatch, {
      orderId,
      pieces: 120,
      kilnDate: "2026-11-02",
    });
    await expectPage<State>({
      catalogue: { materials: { [clayId]: { onHand: 168 } } },
      production: { batches: { [batchId]: { pieces: 120 } } },
    });

    await dispatch(RecordFiring, { batchId, good: 104, rejected: 16 });
    await dispatch(ShipOrder, { orderId });
    await expectPage<State>({
      production: {
        batches: { [batchId]: { good: 104, rejected: 16 } },
        orders: { [orderId]: { shippedAt: expect.any(String) } },
      },
    });
  });

  test("receives stock", async () => {
    await dispatch(Navigate, { location: { view: "inventory" } });
    await dispatch(ReceiveStock, { materialId: clayId, quantity: 60 });
    await expectPage<State>({
      catalogue: { materials: { [clayId]: { onHand: 300 } } },
    });
  });
});
