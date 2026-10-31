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
  PrihvatiPonudu,
  DodajBiljesku,
  SastaviPonudu,
  ZatraziUzorak,
  SpremiUpit,
  PosaljiPonudu,
  IsporuciNarudzbu,
  OtkaziNarudzbu,
  PosaljiUzorak,
  PosaljiUpit,
  IspeciBiskvit,
  IspeciGlazuru,
  IzreziPlocice,
  ZapocniGlaziranje,
  ZapocniIzradu,
} from "../commands/commands.ts";
import {
  BiskvitIspecen,
  KlijentRegistriran,
  UpitZaprimljen,
  GlaziranjeZapoceto,
  GlazuraIspecena,
  IzradaZapoceta,
  NarudzbaOtkazana,
  NarudzbaZaprimljena,
  PlociceIzrezane,
  PonudaPrihvacena,
  UzorakZatrazen,
  ZalihaOslobodena,
  ZalihaRezervirana,
  ZalihaPotrosena,
} from "../events/events.ts";
import { stageOf } from "../domain/stage.ts";
import { catalogue, noCatalogue, reduceCatalogue } from "../projections/catalogue.ts";
import { clients } from "../projections/clients.ts";
import { production } from "../projections/production.ts";
import { sales } from "../projections/sales.ts";
import {
  arabesqueId,
  arabesqueVrstaId,
  clayId,
  fishScaleId,
  glossGlazeId,
  ovalId,
  ovalVrstaId,
  seedData,
} from "../seedData.ts";

const seeded = seedData.reduce((folded, event) => reduceCatalogue(folded, event), noCatalogue);

const anna = { ime: "Anna Keller", email: "anna@example.com" };
const oneColour = { boje: ["004"], povrsina: "sjaj" as const };

describe("the showroom", () => {
  test("registers a customer once and tracks their sample", async () => {
    const { klijentId: customerId, uzorakId: sampleId } = await dispatch(ZatraziUzorak, {
      ...anna,
      plocicaId: arabesqueId,
    });
    expectTypes(ZatraziUzorak, KlijentRegistriran, UzorakZatrazen);

    await dispatch(PosaljiUpit, {
      ...anna,
      upitId: randomUUID(),
      ...oneColour,
      plocicaId: ovalId,
      povrsinaM2: 2,
      poruka: "",
    });
    expectTypes(PosaljiUpit, UpitZaprimljen);

    await dispatch(PosaljiUzorak, { uzorakId: sampleId });
    expectProjection(clients, {
      klijenti: {
        [customerId]: { ime: "Anna Keller", email: "anna@example.com" },
      },
      uzorci: {
        [sampleId]: {
          klijentId: customerId,
          plocicaId: arabesqueId,
          poslan: expect.any(String),
        },
      },
    });
  });

  test("asks for a sample along with the order and keeps the delivery address", async () => {
    const { klijentId: customerId } = await dispatch(PosaljiUpit, {
      ...anna,
      upitId: randomUUID(),
      ...oneColour,
      plocicaId: ovalId,
      povrsinaM2: 3,
      slaganje: "Ravno",
      adresa: "Ilica 1, 10000 Zagreb",
      uzorak: true,
      poruka: "",
    });
    expectTypes(PosaljiUpit, KlijentRegistriran, UpitZaprimljen, UzorakZatrazen);
    expect(Object.values(state(clients).uzorci)).toMatchObject([
      { klijentId: customerId, plocicaId: ovalId },
    ]);
    expect(Object.values(state(sales).upiti)).toMatchObject([
      {
        klijentId: customerId,
        plocicaId: ovalId,
        slaganje: "Ravno",
        adresa: "Ilica 1, 10000 Zagreb",
      },
    ]);
  });

  test("turns away a retired tile", async () => {
    const tile = seeded.plocice[arabesqueId]!;
    given(catalogue, {
      ...seeded,
      plocice: { ...seeded.plocice, [tile.plocicaId]: { ...tile, povucena: true } },
    });
    await expectRejected(
      PosaljiUpit,
      {
        ...anna,
        ...oneColour,
        upitId: randomUUID(),
        plocicaId: arabesqueId,
        povrsinaM2: 1,
        poruka: "",
      },
      "Plocica is not in the catalogue.",
    );
  });

  test("holds an enquiry to the tile's colour chart and combination", async () => {
    const enquiry = {
      ...anna,
      upitId: randomUUID(),
      plocicaId: fishScaleId,
      povrsinaM2: 1,
      poruka: "",
    };
    await expectRejected(
      PosaljiUpit,
      { ...enquiry, ...oneColour, boje: ["004", "029"] },
      "Colour 029 is not on the colour chart.",
    );
    await expectRejected(
      PosaljiUpit,
      { ...enquiry, ...oneColour, boje: ["004", "004"] },
      "Each colour can be chosen only once.",
    );
    await expectRejected(
      PosaljiUpit,
      { ...enquiry, ...oneColour, boje: ["004", "012", "019", "023"] },
      "Fish scale takes at most 3 colours.",
    );
    await dispatch(PosaljiUpit, {
      ...enquiry,
      ...oneColour,
      boje: ["004", "012", "019"],
      posebnaBoja: "a touch warmer than 019",
    });
    expectTypes(PosaljiUpit, KlijentRegistriran, UpitZaprimljen);
  });

  test("takes an enquiry once", async () => {
    const enquiry = {
      ...anna,
      ...oneColour,
      upitId: randomUUID(),
      plocicaId: ovalId,
      povrsinaM2: 2,
    };
    await dispatch(PosaljiUpit, { ...enquiry, poruka: "" });
    await expectRejected(
      PosaljiUpit,
      { ...enquiry, poruka: "Još jednom" },
      "Upit has already been sent.",
    );
  });

  test("keeps a half-filled order under its id until it is sent", async () => {
    const enquiryId = randomUUID();
    const draft = {
      upitId: enquiryId,
      ...oneColour,
      posebnaBoja: "",
      povrsinaM2: 0,
      dostava: "kurir" as const,
      adresa: "",
      uzorak: false,
      ime: "",
      email: "",
      poruka: "",
    };
    await dispatch(SpremiUpit, draft);
    await dispatch(SpremiUpit, { ...draft, plocicaId: ovalId, povrsinaM2: 3, adresa: "Ilica 1" });
    expect(state(sales).nacrti[enquiryId]).toMatchObject({
      plocicaId: ovalId,
      povrsinaM2: 3,
      adresa: "Ilica 1",
    });

    await dispatch(PosaljiUpit, {
      ...anna,
      ...oneColour,
      upitId: enquiryId,
      plocicaId: ovalId,
      povrsinaM2: 3,
      adresa: "Ilica 1",
      poruka: "",
    });
    expect(state(sales).nacrti).toEqual({});
    expect(state(sales).upiti[enquiryId]).toMatchObject({ plocicaId: ovalId, povrsinaM2: 3 });

    await dispatch(SpremiUpit, draft);
    expect(state(sales).nacrti).toEqual({});
  });
});

describe("the studio", () => {
  const terms = {
    komada: 253,
    ukupno: 642,
    rokIzradeDana: 40,
    poruka: "Dear Anna",
  };

  async function placeOrder() {
    const { klijentId: customerId, upitId: enquiryId } = await dispatch(PosaljiUpit, {
      ...anna,
      upitId: randomUUID(),
      plocicaId: arabesqueId,
      povrsinaM2: 2,
      boje: ["004"],
      povrsina: "mat",
      poruka: "For a kitchen splashback.",
    });
    const { ponudaId: quoteId } = await dispatch(SastaviPonudu, { upitId: enquiryId, ...terms });
    await dispatch(PosaljiPonudu, { ponudaId: quoteId });
    const { narudzbaId: orderId } = await dispatch(PrihvatiPonudu, { ponudaId: quoteId });
    return { klijentId: customerId, upitId: enquiryId, ponudaId: quoteId, narudzbaId: orderId };
  }

  test("quotes an enquiry and places the order the client accepts", async () => {
    const {
      klijentId: customerId,
      upitId: enquiryId,
      ponudaId: quoteId,
      narudzbaId: orderId,
    } = await placeOrder();
    expectTypes(PrihvatiPonudu, PonudaPrihvacena, NarudzbaZaprimljena);
    expectProjection(sales, {
      upiti: { [enquiryId]: { ponudaId: quoteId } },
      ponude: { [quoteId]: { status: "prihvacena", narudzbaId: orderId, ...terms } },
    });
    expectProjection(production, {
      narudzbe: {
        [orderId]: {
          klijentId: customerId,
          plocicaId: arabesqueId,
          boje: ["004"],
          povrsina: "mat",
          komada: 253,
        },
      },
    });
    await expectRejected(
      PosaljiPonudu,
      { ponudaId: quoteId },
      "Ponuda must be nacrt, but it is prihvacena.",
    );
  });

  test("keeps notes on a client", async () => {
    const { klijentId: customerId } = await dispatch(ZatraziUzorak, {
      ...anna,
      plocicaId: arabesqueId,
    });
    await dispatch(DodajBiljesku, { klijentId: customerId, tekst: "Prefers matte glazes." });
    expectProjection(clients, {
      biljeske: [{ klijentId: customerId, tekst: "Prefers matte glazes." }],
    });
  });

  async function makeBisque(komada: number, ispravnih: number) {
    const { serijaId } = await dispatch(ZapocniIzradu, { vrstaId: arabesqueVrstaId, komada });
    await dispatch(IzreziPlocice, { serijaId });
    await dispatch(IspeciBiskvit, { serijaId, ispravnih, skartiranih: komada - ispravnih });
    return serijaId;
  }

  test("reserves clay for a shape run and uses it at the bisque firing", async () => {
    const { serijaId } = await dispatch(ZapocniIzradu, { vrstaId: arabesqueVrstaId, komada: 100 });
    expectTypes(ZapocniIzradu, IzradaZapoceta, ZalihaRezervirana);
    expectProjection(catalogue, {
      materijali: { [clayId]: { naStanju: 240, uUpotrebi: 60, rezervirano: { [serijaId]: 60 } } },
    });
    await expectRejected(
      IspeciBiskvit,
      { serijaId, ispravnih: 95, skartiranih: 5 },
      "Serija has not been cut yet.",
    );

    await dispatch(IzreziPlocice, { serijaId });
    expectTypes(IzreziPlocice, PlociceIzrezane);
    await expectRejected(
      IspeciBiskvit,
      { serijaId, ispravnih: 90, skartiranih: 5 },
      "Serija has 100 pieces; ispravnih and skartiranih must add up to that.",
    );
    await dispatch(IspeciBiskvit, { serijaId, ispravnih: 95, skartiranih: 5 });
    expectTypes(IspeciBiskvit, BiskvitIspecen, ZalihaPotrosena);
    expect(state(catalogue).materijali[clayId]).toMatchObject({
      naStanju: 180,
      uUpotrebi: 0,
      rezervirano: {},
    });
    expectProjection(production, {
      izrade: { [serijaId]: { pecenje: { ispravnih: 95, skartiranih: 5 } } },
      biskvit: { [arabesqueVrstaId]: 95 },
    });
  });

  test("refuses a shape run the free clay cannot cover", async () => {
    await expectRejected(
      ZapocniIzradu,
      { vrstaId: arabesqueVrstaId, komada: 500 },
      "Glina za kameninu: 60 kg short.",
    );
    await dispatch(ZapocniIzradu, { vrstaId: arabesqueVrstaId, komada: 300 });
    await expectRejected(
      ZapocniIzradu,
      { vrstaId: arabesqueVrstaId, komada: 150 },
      "Glina za kameninu: 30 kg short.",
    );
  });

  test("makes a shape run for an order only of that order's tile type", async () => {
    const { narudzbaId: orderId } = await placeOrder();
    await expectRejected(
      ZapocniIzradu,
      { vrstaId: ovalVrstaId, komada: 10, narudzbaId: orderId },
      "Narudzba is for a different vrsta.",
    );
  });

  test("glazes bisque from the shelf for one order", async () => {
    const { narudzbaId: orderId } = await placeOrder();
    await makeBisque(100, 95);
    await expectRejected(
      ZapocniGlaziranje,
      { narudzbaId: orderId, komada: 100, tehnika: "sprej" },
      "Only 95 pieces of biskvit are on the shelf.",
    );

    const { serijaId } = await dispatch(ZapocniGlaziranje, {
      narudzbaId: orderId,
      komada: 95,
      tehnika: "sprej",
    });
    expectTypes(ZapocniGlaziranje, GlaziranjeZapoceto, ZalihaRezervirana);
    expectProjection(production, {
      glaziranja: { [serijaId]: { narudzbaId: orderId, vrstaId: arabesqueVrstaId, komada: 95 } },
      biskvit: { [arabesqueVrstaId]: 0 },
    });
    expectProjection(catalogue, {
      materijali: { [glossGlazeId]: { uUpotrebi: 4.75, rezervirano: { [serijaId]: 4.75 } } },
    });

    await dispatch(IspeciGlazuru, { serijaId, ispravnih: 90, skartiranih: 5 });
    expectTypes(IspeciGlazuru, GlazuraIspecena, ZalihaPotrosena);
    expect(state(catalogue).materijali[glossGlazeId]).toMatchObject({
      naStanju: 15.25,
      uUpotrebi: 0,
    });
  });

  test("cancels an order, stops its unfired runs and frees what they had reserved", async () => {
    const { narudzbaId: orderId, upitId: enquiryId } = await placeOrder();
    await makeBisque(100, 95);
    const shape = await dispatch(ZapocniIzradu, {
      vrstaId: arabesqueVrstaId,
      komada: 50,
      narudzbaId: orderId,
    });
    const glaze = await dispatch(ZapocniGlaziranje, {
      narudzbaId: orderId,
      komada: 95,
      tehnika: "sprej",
    });

    await dispatch(OtkaziNarudzbu, { narudzbaId: orderId });
    expectTypes(OtkaziNarudzbu, NarudzbaOtkazana, ZalihaOslobodena, ZalihaOslobodena);
    expectProjection(production, {
      narudzbe: { [orderId]: { otkazana: expect.any(String) } },
      izrade: { [shape.serijaId]: { otkazana: expect.any(String) } },
      glaziranja: { [glaze.serijaId]: { otkazana: expect.any(String) } },
    });
    const { materijali } = state(catalogue);
    expect(materijali[clayId]).toMatchObject({ naStanju: 180, uUpotrebi: 0, rezervirano: {} });
    expect(materijali[glossGlazeId]).toMatchObject({ naStanju: 20, uUpotrebi: 0, rezervirano: {} });

    await expectRejected(
      IspeciGlazuru,
      { serijaId: glaze.serijaId, ispravnih: 95, skartiranih: 0 },
      "Serija has been cancelled.",
    );
    await expectRejected(IsporuciNarudzbu, { narudzbaId: orderId }, "Narudzba has been cancelled.");
    const enquiry = state(sales).upiti[enquiryId]!;
    expect(stageOf(state(sales), state(production), enquiry)).toBe("otkazano");
  });

  test("ships once enough pieces have come out of the glaze firing", async () => {
    const { narudzbaId: orderId, upitId: enquiryId } = await placeOrder();
    await makeBisque(300, 280);
    const first = await dispatch(ZapocniGlaziranje, {
      narudzbaId: orderId,
      komada: 253,
      tehnika: "kist",
    });
    await dispatch(IspeciGlazuru, { serijaId: first.serijaId, ispravnih: 240, skartiranih: 13 });
    await expectRejected(
      IsporuciNarudzbu,
      { narudzbaId: orderId },
      "Only 240 of 253 pieces have come out of the glaze firing.",
    );

    const second = await dispatch(ZapocniGlaziranje, {
      narudzbaId: orderId,
      komada: 13,
      tehnika: "kist",
    });
    await dispatch(IspeciGlazuru, { serijaId: second.serijaId, ispravnih: 13, skartiranih: 0 });
    await dispatch(IsporuciNarudzbu, { narudzbaId: orderId });

    expectProjection(production, {
      narudzbe: { [orderId]: { isporucena: expect.any(String) } },
    });
    const enquiry = state(sales).upiti[enquiryId]!;
    expect(stageOf(state(sales), state(production), enquiry)).toBe("isporuceno");
  });
});
