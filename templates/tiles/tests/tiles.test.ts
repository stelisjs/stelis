import { describe, expect, test } from "vitest";
import {
  dispatch,
  expectProjection,
  expectRejected,
  expectTypes,
  given,
  state,
} from "stelisjs/testing";
import {
  AcceptQuote,
  AddNote,
  DraftQuote,
  RecordFiring,
  RequestSample,
  ScheduleBatch,
  SendQuote,
  ShipOrder,
  ShipSample,
  SubmitEnquiry,
} from "../commands/commands.ts";
import {
  BatchScheduled,
  CustomerRegistered,
  EnquiryReceived,
  OrderPlaced,
  QuoteAccepted,
  SampleRequested,
  StockUsed,
} from "../events/events.ts";
import { initial, ledger, reduce, stageOf } from "../events/projection.ts";
import { arabesqueId, clayId, fishScaleId, glossGlazeId, ovalId, seedData } from "../seedData.ts";

const seeded = seedData.reduce((folded, event) => reduce(folded, event), initial);

const anna = { name: "Anna Keller", email: "anna@example.com" };
const oneColour = { colours: ["004"], finish: "sjaj" as const, mesh: false };

describe("the showroom", () => {
  test("registers a customer once and tracks their sample", async () => {
    const { customerId, sampleId } = await dispatch(RequestSample, {
      ...anna,
      tileId: arabesqueId,
    });
    expectTypes(RequestSample, CustomerRegistered, SampleRequested);

    await dispatch(SubmitEnquiry, {
      ...anna,
      ...oneColour,
      tileId: ovalId,
      areaSqm: 2,
      message: "",
    });
    expectTypes(SubmitEnquiry, EnquiryReceived);

    await dispatch(ShipSample, { sampleId });
    expectProjection(ledger, {
      customers: {
        [customerId]: { name: "Anna Keller", email: "anna@example.com" },
      },
      samples: {
        [sampleId]: {
          customerId,
          tileId: arabesqueId,
          shippedAt: expect.any(String),
        },
      },
    });
  });

  test("turns away a retired tile", async () => {
    const tile = seeded.tiles[arabesqueId]!;
    given(ledger, {
      ...seeded,
      tiles: { ...seeded.tiles, [tile.tileId]: { ...tile, retired: true } },
    });
    await expectRejected(
      SubmitEnquiry,
      { ...anna, ...oneColour, tileId: arabesqueId, areaSqm: 1, message: "" },
      "Te pločice nema u katalogu.",
    );
  });

  test("holds an enquiry to the tile's colour chart and combination", async () => {
    const enquiry = { ...anna, tileId: fishScaleId, areaSqm: 1, message: "" };
    await expectRejected(
      SubmitEnquiry,
      { ...enquiry, ...oneColour, colours: ["004", "029"] },
      "Boje 029 nema na karti boja.",
    );
    await expectRejected(
      SubmitEnquiry,
      { ...enquiry, ...oneColour, colours: ["004", "004"] },
      "Svaku boju možete odabrati samo jednom.",
    );
    await expectRejected(
      SubmitEnquiry,
      { ...enquiry, ...oneColour, colours: ["004", "012", "019", "023"] },
      "Fish scale: najveći broj boja je 3.",
    );
    await expectRejected(
      SubmitEnquiry,
      { ...enquiry, ...oneColour, tileId: arabesqueId, mesh: true },
      "Arabesque ne dolazi s mrežicom po izboru.",
    );
    await dispatch(SubmitEnquiry, {
      ...enquiry,
      ...oneColour,
      colours: ["004", "012", "019"],
      mesh: true,
      customColour: "a touch warmer than 019",
    });
    expectTypes(SubmitEnquiry, CustomerRegistered, EnquiryReceived);
  });
});

describe("the studio", () => {
  const terms = {
    pieces: 253,
    total: 642,
    leadTimeDays: 40,
    message: "Dear Anna",
  };

  async function placeOrder() {
    const { customerId, enquiryId } = await dispatch(SubmitEnquiry, {
      ...anna,
      tileId: arabesqueId,
      areaSqm: 2,
      colours: ["004"],
      finish: "mat",
      mesh: false,
      message: "For a kitchen splashback.",
    });
    const { quoteId } = await dispatch(DraftQuote, { enquiryId, ...terms });
    await dispatch(SendQuote, { quoteId });
    const { orderId } = await dispatch(AcceptQuote, { quoteId });
    return { customerId, enquiryId, quoteId, orderId };
  }

  test("quotes an enquiry and places the order the client accepts", async () => {
    const { customerId, enquiryId, quoteId, orderId } = await placeOrder();
    expectTypes(AcceptQuote, QuoteAccepted, OrderPlaced);
    expectProjection(ledger, {
      enquiries: { [enquiryId]: { quoteId } },
      quotes: { [quoteId]: { status: "accepted", orderId, ...terms } },
      orders: {
        [orderId]: {
          customerId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "mat",
          pieces: 253,
        },
      },
    });
    await expectRejected(SendQuote, { quoteId }, "Ponuda mora biti u pripremi, a prihvaćena je.");
  });

  test("keeps notes on a client", async () => {
    const { customerId } = await dispatch(RequestSample, {
      ...anna,
      tileId: arabesqueId,
    });
    await dispatch(AddNote, { customerId, text: "Prefers matte glazes." });
    expectProjection(ledger, {
      notes: [{ customerId, text: "Prefers matte glazes." }],
    });
  });

  test("takes clay and glaze from stock when a batch is scheduled", async () => {
    const { orderId } = await placeOrder();
    const { batchId } = await dispatch(ScheduleBatch, {
      orderId,
      pieces: 100,
      kilnDate: "2026-11-02",
    });
    expectTypes(ScheduleBatch, BatchScheduled, StockUsed, StockUsed);
    expectProjection(ledger, {
      materials: { [clayId]: { onHand: 180 }, [glossGlazeId]: { onHand: 15 } },
      batches: { [batchId]: { orderId, pieces: 100, kilnDate: "2026-11-02" } },
    });
  });

  test("refuses a batch the stock cannot cover", async () => {
    const { orderId } = await placeOrder();
    await expectRejected(
      ScheduleBatch,
      { orderId, pieces: 500, kilnDate: "2026-11-02" },
      "Glina za kameninu: nedostaje 60 kg.",
    );
  });

  test("ships once enough sound pieces have been fired", async () => {
    const { orderId, enquiryId } = await placeOrder();
    const first = await dispatch(ScheduleBatch, {
      orderId,
      pieces: 200,
      kilnDate: "2026-11-02",
    });
    await dispatch(RecordFiring, {
      batchId: first.batchId,
      good: 170,
      rejected: 30,
    });
    await expectRejected(
      ShipOrder,
      { orderId },
      "Iz peći je ispravno izašlo tek 170 od 253 komada.",
    );

    const second = await dispatch(ScheduleBatch, {
      orderId,
      pieces: 100,
      kilnDate: "2026-11-09",
    });
    await expectRejected(
      RecordFiring,
      { batchId: second.batchId, good: 90, rejected: 5 },
      "Serija ima 100 komada; upišite svaki.",
    );
    await dispatch(RecordFiring, {
      batchId: second.batchId,
      good: 90,
      rejected: 10,
    });
    await dispatch(ShipOrder, { orderId });

    expectProjection(ledger, {
      orders: { [orderId]: { shippedAt: expect.any(String) } },
    });
    const folded = state(ledger);
    expect(stageOf(folded, folded.enquiries[enquiryId]!)).toBe("shipped");
  });
});
