import { randomUUID } from "node:crypto";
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
  SaveEnquiry,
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
import { stageOf } from "../domain/stage.ts";
import { catalogue, noCatalogue, reduceCatalogue } from "../projections/catalogue.ts";
import { clients } from "../projections/clients.ts";
import { production } from "../projections/production.ts";
import { sales } from "../projections/sales.ts";
import { arabesqueId, clayId, fishScaleId, glossGlazeId, ovalId, seedData } from "../seedData.ts";

const seeded = seedData.reduce((folded, event) => reduceCatalogue(folded, event), noCatalogue);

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
      enquiryId: randomUUID(),
      ...oneColour,
      tileId: ovalId,
      areaSqm: 2,
      message: "",
    });
    expectTypes(SubmitEnquiry, EnquiryReceived);

    await dispatch(ShipSample, { sampleId });
    expectProjection(clients, {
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

  test("asks for a sample along with the order and keeps the delivery address", async () => {
    const { customerId } = await dispatch(SubmitEnquiry, {
      ...anna,
      enquiryId: randomUUID(),
      ...oneColour,
      tileId: ovalId,
      areaSqm: 3,
      layout: "Ravno",
      address: "Ilica 1, 10000 Zagreb",
      sample: true,
      message: "",
    });
    expectTypes(SubmitEnquiry, CustomerRegistered, EnquiryReceived, SampleRequested);
    expect(Object.values(state(clients).samples)).toMatchObject([{ customerId, tileId: ovalId }]);
    expect(Object.values(state(sales).enquiries)).toMatchObject([
      { customerId, tileId: ovalId, layout: "Ravno", address: "Ilica 1, 10000 Zagreb" },
    ]);
  });

  test("turns away a retired tile", async () => {
    const tile = seeded.tiles[arabesqueId]!;
    given(catalogue, {
      ...seeded,
      tiles: { ...seeded.tiles, [tile.tileId]: { ...tile, retired: true } },
    });
    await expectRejected(
      SubmitEnquiry,
      {
        ...anna,
        ...oneColour,
        enquiryId: randomUUID(),
        tileId: arabesqueId,
        areaSqm: 1,
        message: "",
      },
      "Te pločice nema u katalogu.",
    );
  });

  test("holds an enquiry to the tile's colour chart and combination", async () => {
    const enquiry = {
      ...anna,
      enquiryId: randomUUID(),
      tileId: fishScaleId,
      areaSqm: 1,
      message: "",
    };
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

  test("takes an enquiry once", async () => {
    const enquiry = { ...anna, ...oneColour, enquiryId: randomUUID(), tileId: ovalId, areaSqm: 2 };
    await dispatch(SubmitEnquiry, { ...enquiry, message: "" });
    await expectRejected(
      SubmitEnquiry,
      { ...enquiry, message: "Još jednom" },
      "Taj je upit već poslan.",
    );
  });

  test("keeps a half-filled order under its id until it is sent", async () => {
    const enquiryId = randomUUID();
    const draft = {
      enquiryId,
      ...oneColour,
      customColour: "",
      areaSqm: 0,
      delivery: "courier" as const,
      address: "",
      sample: false,
      name: "",
      email: "",
      message: "",
    };
    await dispatch(SaveEnquiry, draft);
    await dispatch(SaveEnquiry, { ...draft, tileId: ovalId, areaSqm: 3, address: "Ilica 1" });
    expect(state(sales).drafts[enquiryId]).toMatchObject({
      tileId: ovalId,
      areaSqm: 3,
      address: "Ilica 1",
    });

    await dispatch(SubmitEnquiry, {
      ...anna,
      ...oneColour,
      enquiryId,
      tileId: ovalId,
      areaSqm: 3,
      address: "Ilica 1",
      message: "",
    });
    expect(state(sales).drafts).toEqual({});
    expect(state(sales).enquiries[enquiryId]).toMatchObject({ tileId: ovalId, areaSqm: 3 });

    await dispatch(SaveEnquiry, draft);
    expect(state(sales).drafts).toEqual({});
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
      enquiryId: randomUUID(),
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
    expectProjection(sales, {
      enquiries: { [enquiryId]: { quoteId } },
      quotes: { [quoteId]: { status: "accepted", orderId, ...terms } },
    });
    expectProjection(production, {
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
    expectProjection(clients, {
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
    expectProjection(catalogue, {
      materials: { [clayId]: { onHand: 180 }, [glossGlazeId]: { onHand: 15 } },
    });
    expectProjection(production, {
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

    expectProjection(production, {
      orders: { [orderId]: { shippedAt: expect.any(String) } },
    });
    const enquiry = state(sales).enquiries[enquiryId]!;
    expect(stageOf(state(sales), state(production), enquiry)).toBe("shipped");
  });
});
