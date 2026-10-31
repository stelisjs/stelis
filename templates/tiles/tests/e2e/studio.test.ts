import { describe, expect, test } from "vitest";
import { dispatch, emit, expectPage } from "stelisjs/testing";
import {
  DodajBiljesku,
  SastaviPonudu,
  ZaprimiZalihu,
  PosaljiPonudu,
  IsporuciNarudzbu,
  IspeciBiskvit,
  IspeciGlazuru,
  IzreziPlocice,
  ZapocniGlaziranje,
  ZapocniIzradu,
} from "../../commands/commands.ts";
import {
  KlijentRegistriran,
  UpitZaprimljen,
  NarudzbaZaprimljena,
  PonudaPrihvacena,
  PonudaSastavljena,
  PonudaPoslana,
} from "../../events/events.ts";
import { arabesqueId, arabesqueVrstaId, clayId } from "../../seedData.ts";
import type { State } from "../../ui/studio/state.ts";
import { Navigate } from "../../ui/studio/ui.ts";

const anna = { ime: "Anna Keller", email: "anna@example.com" };

async function enquiry() {
  const customerId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  await emit(KlijentRegistriran, { klijentId: customerId, ...anna });
  await emit(UpitZaprimljen, {
    upitId: enquiryId,
    klijentId: customerId,
    plocicaId: arabesqueId,
    povrsinaM2: 2,
    boje: ["004"],
    povrsina: "sjaj",
    poruka: "For a kitchen splashback.",
    timestamp: new Date().toISOString(),
  });
  return { customerId, enquiryId };
}

describe("the studio", () => {
  test("drafts a quote for an enquiry and sends it", async () => {
    const { enquiryId } = await enquiry();
    await dispatch(Navigate, { location: { view: "enquiries", enquiryId } });
    await expectPage<State>({ location: { view: "enquiries", enquiryId } });

    const { ponudaId: quoteId } = await dispatch(SastaviPonudu, {
      upitId: enquiryId,
      komada: 143,
      ukupno: 660,
      rokIzradeDana: 45,
      poruka: "Dear Anna",
    });
    await expectPage<State>({
      sales: {
        upiti: { [enquiryId]: { ponudaId: quoteId } },
        ponude: { [quoteId]: { status: "nacrt", komada: 143 } },
      },
    });

    await dispatch(PosaljiPonudu, { ponudaId: quoteId });
    await expectPage<State>({
      sales: { ponude: { [quoteId]: { status: "poslana" } } },
    });
  });

  test("keeps notes on a client", async () => {
    const { customerId } = await enquiry();
    await dispatch(Navigate, { location: { view: "clients", customerId } });
    await dispatch(DodajBiljesku, { klijentId: customerId, tekst: "Prefers matte glazes." });
    await expectPage<State>({
      clients: { biljeske: [{ klijentId: customerId, tekst: "Prefers matte glazes." }] },
    });
  });

  test("fires an order through the kiln and ships it", async () => {
    const { customerId, enquiryId } = await enquiry();
    const quoteId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const at = new Date().toISOString();
    await emit(PonudaSastavljena, {
      ponudaId: quoteId,
      upitId: enquiryId,
      komada: 100,
      ukupno: 400,
      rokIzradeDana: 30,
      poruka: "Dear Anna",
    });
    await emit(PonudaPoslana, { ponudaId: quoteId, timestamp: at });
    await emit(PonudaPrihvacena, { ponudaId: quoteId, timestamp: at });
    await emit(NarudzbaZaprimljena, {
      narudzbaId: orderId,
      ponudaId: quoteId,
      klijentId: customerId,
      plocicaId: arabesqueId,
      boje: ["004"],
      povrsina: "sjaj",
      komada: 100,
      timestamp: at,
    });

    await dispatch(Navigate, { location: { view: "production" } });
    const { serijaId } = await dispatch(ZapocniIzradu, {
      vrstaId: arabesqueVrstaId,
      komada: 120,
      narudzbaId: orderId,
    });
    await expectPage<State>({
      catalogue: { materijali: { [clayId]: { naStanju: 240, rezervirano: { [serijaId]: 72 } } } },
      production: { izrade: { [serijaId]: { komada: 120 } } },
    });

    await dispatch(IzreziPlocice, { serijaId });
    await dispatch(IspeciBiskvit, { serijaId, ispravnih: 104, skartiranih: 16 });
    const glaze = await dispatch(ZapocniGlaziranje, {
      narudzbaId: orderId,
      komada: 100,
      tehnika: "sprej",
    });
    await dispatch(IspeciGlazuru, { serijaId: glaze.serijaId, ispravnih: 100, skartiranih: 0 });
    await dispatch(IsporuciNarudzbu, { narudzbaId: orderId });
    await expectPage<State>({
      catalogue: { materijali: { [clayId]: { naStanju: 168 } } },
      production: {
        biskvit: { [arabesqueVrstaId]: 4 },
        narudzbe: { [orderId]: { isporucena: expect.any(String) } },
      },
    });
  });

  test("receives stock", async () => {
    await dispatch(Navigate, { location: { view: "inventory" } });
    await dispatch(ZaprimiZalihu, { materijalId: clayId, kolicina: 60 });
    await expectPage<State>({
      catalogue: { materijali: { [clayId]: { naStanju: 300 } } },
    });
  });
});
