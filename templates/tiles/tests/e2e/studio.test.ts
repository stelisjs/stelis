import { describe, expect, test, vi } from "vitest";
import { dispatch, emit, expectPage, page } from "stelisjs/testing";
import { Connect } from "stelisjs/plugins/google-calendar/commands";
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
import { short, todayDay } from "../../ui/studio/productionMock.ts";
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

    await dispatch(Navigate, { location: { view: "plan" } });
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
    await dispatch(Navigate, { location: { view: "settings", section: "employees" } });
    const forming = page().getByRole("checkbox", { name: "Lorena: Oblikovanje" });
    await forming.click();
    await expect.poll(() => forming.isChecked()).toBe(true);
    await expectPage<State>({
      zaposlenici: { vjestine: { Lorena: ["glaziranje", "oslikavanje", "oblikovanje"] } },
    });
  });

  test("changes the colour", async () => {
    await dispatch(Navigate, { location: { view: "settings", section: "appearance" } });
    await page().getByRole("radio", { name: "#1f6f9f" }).click();
    await expectPage<State>({ colour: "#1f6f9f" });
    const primary = () =>
      page().evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--primary").trim(),
      );
    await expect.poll(primary).toBe("#1f6f9f");
  });

  test("moves an order up the plan and its estimate comes forward", async () => {
    await dispatch(Navigate, { location: { view: "plan" } });
    const babic = page().getByRole("row").filter({ hasText: "Babić" });
    await babic.getByText(short(43)).waitFor();

    const grip = page().getByRole("button", { name: "Babić: premjesti" });
    const kovac = page().getByRole("row").filter({ hasText: "Kovač" });
    await grip.hover();
    await page().mouse.down();
    await kovac.hover();
    await kovac.hover({ position: { x: 20, y: 5 } });
    await page().mouse.up();
    await expectPage<State>({
      planSettings: { priority: ["maric", "horvat", "babic", "kovac"] },
    });
    await babic.getByText(short(40)).waitFor();
  });

  test("edits an order's steps", async () => {
    await dispatch(Navigate, { location: { view: "plan" } });
    await page().getByRole("button", { name: "Kovač: uredi korake" }).click();
    await page().getByLabel("Kovač: Sušenje, dana").fill("3");
    await expectPage<State>({ planSettings: { orders: { kovac: { days: { dry: 3 } } } } });
  });

  test("puts a person on godišnji from the calendar and the plan notes it", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByRole("button", { name: "Novo" }).click();
    await page().getByRole("menuitem", { name: "Godišnji" }).click();
    const dialog = page().getByRole("dialog");
    await dialog.getByLabel("Osoba").selectOption("1");
    await dialog.getByLabel("Od").fill("2026-10-07");
    await dialog.getByLabel("Do").fill("2026-10-09");
    await dialog
      .getByRole("cell", { name: /^\+\d+ d$/ })
      .first()
      .waitFor();
    await dialog.getByRole("button", { name: "Spremi" }).click();
    await dialog.waitFor({ state: "detached" });
    const cancel = page().getByRole("button", { name: /^Otkaži godišnji: Mihael, / });
    await cancel.waitFor();
    const heading = page().getByRole("heading", { level: 2 });
    while (!/listopad/i.test((await heading.textContent()) ?? "")) {
      await page().getByRole("button", { name: "Prethodni mjesec" }).click();
    }
    await page().getByText("Mihael · godišnji").waitFor();

    await dispatch(Navigate, { location: { view: "plan" } });
    await page().getByLabel("Godišnji tijekom izrade").first().waitFor();
    await dispatch(Navigate, { location: { view: "calendar" } });
    await cancel.click();
    await page().getByText("Nitko nije na godišnjem.").waitFor();
    await expectPage<State>({ zaposlenici: { godisnji: {} } });
  });

  test("filters the calendar by person", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByText("Babić · Oblikovanje").waitFor();

    const hidden = { who: ["person-1"], orders: [], calendars: [] };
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
    const danas = page().getByRole("button", { name: "Danas" });
    expect(await danas.isEnabled()).toBe(true);

    await page().getByRole("button", { name: "Sljedeći mjesec" }).click();
    await expect.poll(() => heading.textContent()).not.toBe(thisMonth);
    await danas.click();
    await expect.poll(() => heading.textContent()).toBe(thisMonth);
    expect(await page().locator('[role="cell"].selected-day').getAttribute("data-date")).toBe(
      isoOf(clampToPlan(todayDay())),
    );
    expect(await danas.isDisabled()).toBe(true);

    await page()
      .getByRole("group", { name: "Prikaz kalendara" })
      .getByRole("button", { name: "Tjedan" })
      .click();
    await heading.locator("xpath=following-sibling::button[1]").click();
    await expect.poll(() => danas.isEnabled()).toBe(true);
    await danas.click();
    await expect.poll(() => danas.isDisabled()).toBe(true);
  });

  test("selects a day from either calendar and shows its week", async () => {
    await dispatch(Navigate, { location: { view: "calendar" } });
    await page().getByText("Babić · Oblikovanje").waitFor();
    const month = isoOf(clampToPlan(todayDay())).slice(0, 7);
    const selected = page().locator('[role="cell"].selected-day');
    const miniDay = (day: string) => page().getByRole("button", { name: day, exact: true });
    const views = page().getByRole("group", { name: "Prikaz kalendara" });
    expect(await selected.count()).toBe(0);

    await views.getByRole("button", { name: "Tjedan" }).click();
    await miniDay("15").click();
    await selected.waitFor();
    expect(await selected.getAttribute("data-date")).toBe(`${month}-15`);
    expect(await miniDay("15").getAttribute("aria-pressed")).toBe("true");

    await views.getByRole("button", { name: "Mjesec" }).click();
    await page().locator(`[role="cell"][data-date="${month}-20"]`).click();
    await expect.poll(() => selected.getAttribute("data-date")).toBe(`${month}-20`);
    expect(await miniDay("20").getAttribute("aria-pressed")).toBe("true");
  });

  test("shows the Google calendar's events beside the plan until it is hidden", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "radiona.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "tajna");
    vi.stubEnv("GOOGLE_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64"));
    const today = isoOf(clampToPlan(todayDay()));
    const local = fetch;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (!url.hostname.endsWith("googleapis.com")) {
        return local(input, init);
      }
      return Response.json(
        url.pathname === "/token"
          ? { access_token: "token", refresh_token: "osvjezi" }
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
      await dispatch(Connect, { code: "kod", redirectUri: "http://localhost:1237/" });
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
