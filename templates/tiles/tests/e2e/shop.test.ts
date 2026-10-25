import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import {
  bots,
  dispatch,
  emit,
  expectPage,
  expectRejected,
  page,
  pageState,
} from "stelisjs/testing";
import { AcceptQuote, GenerateImage } from "../../commands/commands.ts";
import {
  CustomerRegistered,
  EnquiryReceived,
  QuoteDrafted,
  QuoteSent,
  TileRetired,
} from "../../events/events.ts";
import { VISUALISER } from "../../events/schema.ts";
import { arabesqueId, fishScaleId, ovalId } from "../../seedData.ts";
import type { State } from "../../ui/shop/state.ts";
import { DismissError, Navigate, SendEnquiry, SendSampleRequest } from "../../ui/shop/ui.ts";

const anna = { name: "Anna Keller", email: "anna@example.com" };

describe("the shop", () => {
  test("opens on the seeded catalogue and follows a tile", async () => {
    await expectPage<State>({
      location: { page: "catalogue" },
      ledger: {
        tiles: { [arabesqueId]: { name: "Arabesque", retired: false } },
      },
    });
    await dispatch(Navigate, {
      location: { page: "tile", tileId: arabesqueId },
    });
    await expectPage<State>({
      location: { page: "tile", tileId: arabesqueId },
    });
  });

  test("follows a shape through its colours to the enquiry", async () => {
    const location = async () => (await pageState<State>()).location;
    await dispatch(Navigate, { location: { page: "shapes" } });

    await page()
      .getByRole("link", { name: /^Fish scale/ })
      .click();
    await expect.poll(location).toEqual({ page: "shapes", tileId: fishScaleId });

    await page().getByRole("link", { name: "Nastavite na odabir boja" }).click();
    await expect.poll(location).toEqual({ page: "tile", tileId: fishScaleId });

    await page().getByRole("option", { name: "Boja 012" }).click();
    await page().getByRole("button", { name: "Nastavite na upit za ponudu" }).click();
    await expect.poll(location).toEqual({ page: "enquiry", tileId: fishScaleId });
    await page().getByText("012").waitFor();
  });

  test("lands on the customer's page after a sample request", async () => {
    await dispatch(SendSampleRequest, { ...anna, tileId: arabesqueId });
    const { location, ledger } = await pageState<State>();
    expect(location.page).toBe("customer");
    const customer = Object.values(ledger.customers)[0];
    expect(customer).toMatchObject(anna);
    expect(Object.values(ledger.samples)).toMatchObject([
      { customerId: customer?.customerId, tileId: arabesqueId },
    ]);
  });

  test("accepts a quote from its page", async () => {
    const customerId = crypto.randomUUID();
    const enquiryId = crypto.randomUUID();
    const quoteId = crypto.randomUUID();
    const at = new Date().toISOString();
    await emit(CustomerRegistered, { customerId, ...anna });
    await emit(EnquiryReceived, {
      enquiryId,
      customerId,
      tileId: ovalId,
      areaSqm: 1.5,
      colours: ["012", "023"],
      finish: "sjaj",
      mesh: true,
      message: "",
      at,
    });
    await emit(QuoteDrafted, {
      quoteId,
      enquiryId,
      pieces: 174,
      total: 585.75,
      leadTimeDays: 30,
      message: "Dear Anna",
    });
    await emit(QuoteSent, { quoteId, at });

    await dispatch(Navigate, { location: { page: "quote", quoteId } });
    await expectPage<State>({
      ledger: { quotes: { [quoteId]: { status: "sent" } } },
    });

    await dispatch(AcceptQuote, { quoteId });
    await expectPage<State>({
      ledger: {
        quotes: {
          [quoteId]: { status: "accepted", orderId: expect.any(String) },
        },
      },
    });
  });

  test("shows why an enquiry was turned away until dismissed", async () => {
    await emit(TileRetired, { tileId: arabesqueId });
    await expectRejected(
      SendEnquiry,
      {
        ...anna,
        tileId: arabesqueId,
        areaSqm: 1,
        colours: ["004"],
        finish: "mat",
        mesh: false,
        message: "",
      },
      "Te pločice nema u katalogu.",
    );
    await expectPage<State>({ error: "Te pločice nema u katalogu." });
    await dispatch(DismissError, {});
    await expectPage<State>({ error: undefined });
  });

  test("shows the chosen tile in the client's own kitchen", async () => {
    const kitchen = await readFile(
      new URL("../../ui/shop/images/arabesque-kuhinja.jpg", import.meta.url),
    );
    const passThrough = globalThis.fetch;
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://generativelanguage.googleapis.com/")
        ? Promise.resolve(
            Response.json({
              steps: [
                {
                  type: "model_output",
                  content: [
                    { type: "image", mime_type: "image/jpeg", data: kitchen.toString("base64") },
                  ],
                },
              ],
            }),
          )
        : passThrough(url, init),
    );
    bots({
      [VISUALISER]: async (session) => {
        const [message] = session.messages;
        await session.tool(GenerateImage, {
          photoId: message!.attachments![0]!.attachmentId,
          tileId: arabesqueId,
          colours: message!.content.match(/^Boje: (.*)$/m)![1]!.split(", "),
          finish: "sjaj",
          prompt: "Tile the backsplash between the worktop and the wall cabinets.",
        });
        await session.say("Pločice smo postavili na zid iznad radne ploče.");
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "tile", tileId: arabesqueId } });
      await page().getByRole("option", { name: "Boja 004" }).click();
      await page()
        .getByLabel("Fotografija prostora")
        .setInputFiles({ name: "kuhinja.jpg", mimeType: "image/jpeg", buffer: kitchen });
      await page().getByRole("button", { name: "Prikaži u mom prostoru" }).click();

      await page().getByText("Pločice smo postavili na zid iznad radne ploče.").waitFor();
      const [chatId, room] = Object.entries((await pageState<State>()).rooms)[0]!;
      expect(room).toMatchObject({ running: [], failed: false });
      const image = room.messages.find((message) => message.from === "studio")!.files[0]!;
      expect(
        await page().getByRole("img", { name: "Arabesque, boje 004" }).getAttribute("src"),
      ).toMatch(new RegExp(`/api/chats/${chatId}/attachments/${image.attachmentId}$`));
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
