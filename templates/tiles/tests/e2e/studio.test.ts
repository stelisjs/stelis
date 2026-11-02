import { describe, expect, test, vi } from "vitest";
import { dispatch, emit, expectPage, page } from "stelisjs/testing";
import { Connected } from "stelisjs/plugins/google-calendar/events";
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
import { clampToPlan, isoOf, nothingHidden } from "../../ui/studio/calendarTasks.ts";
import { todayDay } from "../../ui/studio/productionMock.ts";
import { FilterCalendar, Navigate } from "../../ui/studio/ui.ts";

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

  test("teaches an employee a skill", async () => {
    await dispatch(Navigate, { location: { view: "employees" } });
    await page().getByRole("checkbox", { name: "Lorena: Oblikovanje" }).click();
    await expectPage<State>({
      skills: [
        ["glaze", "paint", "form"],
        ["form", "cut"],
      ],
    });
  });

  test("filters the calendar by person", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByText("Babić · Oblikovanje").waitFor();

    const hidden = { who: ["person-1"], orders: [], kinds: [], calendars: [] };
    await dispatch(FilterCalendar, { hidden });
    await expectPage<State>({ hiddenTasks: hidden });
    await page().getByText("Babić · Oblikovanje").waitFor({ state: "detached" });
    expect(await page().getByText("Horvat · Glaziranje").count()).toBeGreaterThan(0);
  });

  test("moves the calendar a month ahead from the mini calendar and back to today", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByText("Babić · Oblikovanje").waitFor();
    const heading = page().getByRole("heading", { level: 2 });
    const thisMonth = await heading.textContent();

    await page().getByRole("button", { name: "Sljedeći mjesec" }).click();
    await expect.poll(() => heading.textContent()).not.toBe(thisMonth);
    await page().getByRole("button", { name: "Danas" }).click();
    await expect.poll(() => heading.textContent()).toBe(thisMonth);
  });

  test("selects a day from either calendar and shows its week", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByText("Babić · Oblikovanje").waitFor();
    const month = isoOf(clampToPlan(todayDay())).slice(0, 7);
    const selected = page().locator('[role="cell"].selected-day');
    const miniDay = (day: string) => page().getByRole("button", { name: day, exact: true });
    expect(await selected.count()).toBe(0);

    await page().getByRole("button", { name: "Tjedan" }).click();
    await miniDay("15").click();
    await selected.waitFor();
    expect(await selected.getAttribute("data-date")).toBe(`${month}-15`);
    expect(await miniDay("15").getAttribute("aria-pressed")).toBe("true");

    await page().getByRole("button", { name: "Mjesec", exact: true }).click();
    await page().locator(`[role="cell"][data-date="${month}-20"]`).click();
    await expect.poll(() => selected.getAttribute("data-date")).toBe(`${month}-20`);
    expect(await miniDay("20").getAttribute("aria-pressed")).toBe("true");
  });

  test("shows the Google calendar's events beside the plan until it is hidden", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "radiona.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "tajna");
    await emit(Connected, { refreshToken: "osvjezi" });
    const today = isoOf(clampToPlan(todayDay()));
    const local = fetch;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (!url.hostname.endsWith("googleapis.com")) return local(input, init);
      return Response.json(
        url.pathname === "/token"
          ? { access_token: "token" }
          : {
              summary: "Obveze",
              items: [
                {
                  id: "sajam",
                  summary: "Sajam keramike",
                  start: { date: today },
                  end: { date: today },
                },
              ],
            },
      );
    });

    try {
      await dispatch(Navigate, { location: { view: "calendar" } });
      await page().getByText("Sajam keramike").waitFor();
      await page().getByText("Obveze", { exact: true }).waitFor();

      const hidden = { ...nothingHidden, calendars: ["google"] };
      await dispatch(FilterCalendar, { hidden });
      await page().getByText("Sajam keramike").waitFor({ state: "detached" });
      expect(await page().getByText("Babić · Oblikovanje").count()).toBeGreaterThan(0);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
