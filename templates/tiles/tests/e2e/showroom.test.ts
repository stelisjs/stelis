import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import { bots, dispatch, page, pageState } from "stelisjs/testing";
import { GenerateImage } from "../../commands/commands.ts";
import { VISUALISER } from "../../events/schema.ts";
import { arabesqueId, fishScaleId, moduleId, ovalId } from "../../seedData.ts";
import type { State } from "../../ui/showroom/state.ts";
import { Navigate } from "../../ui/showroom/ui.ts";

const kitchen = await readFile(
  new URL("../../ui/showroom/images/arabesque-kuhinja.jpg", import.meta.url),
);

const section = (title: RegExp) => page().getByRole("button", { name: title }).click();
const summary = () => page().getByRole("complementary", { name: "Sažetak narudžbe" });

async function upload() {
  await page()
    .getByLabel("Učitajte svoju fotografiju")
    .setInputFiles({ name: "kuhinja.jpg", mimeType: "image/jpeg", buffer: kitchen });
}

describe("the showroom", () => {
  test("shows a sample kitchen in the order form until the client uploads a photo", async () => {
    await dispatch(Navigate, { location: { page: "order" } });
    await section(/Pogledajte u svom prostoru/);
    const photo = page().getByRole("img", { name: "Vaša fotografija" });
    expect(await photo.getAttribute("src")).toMatch(/primjer-prije/);
    expect(await page().getByRole("img", { name: "Vaš prostor s pločicama" }).count()).toBe(0);
    expect(await page().getByText("izrađen pomoću umjetne inteligencije").count()).toBe(0);
    expect(
      await page().getByRole("button", { name: "Najprije odaberite oblik" }).isDisabled(),
    ).toBe(true);

    await upload();
    await expect.poll(() => photo.getAttribute("src")).toMatch(/^blob:/);
  });

  test("orders a shape online from its details in the catalogue", async () => {
    await page()
      .locator("#kolekcije")
      .getByRole("button", { name: /^Module/ })
      .click();
    const sheet = page().getByRole("dialog", { name: "Module" });
    await sheet.getByText("Shema slaganja").waitFor();
    await sheet.getByRole("button", { name: "Naruči online" }).click();

    await expect
      .poll(async () => (await pageState<State>()).location)
      .toEqual({ page: "order", tileId: moduleId });
    expect(await sheet.count()).toBe(0);
    await summary().getByText("Module", { exact: true }).waitFor();
  });

  test("picks a shape with its default colours already chosen", async () => {
    await page().getByRole("button", { name: "Naruči online" }).click();
    await expect.poll(async () => (await pageState<State>()).location).toEqual({ page: "order" });
    await page()
      .getByRole("button", { name: /^Module/ })
      .click();

    await page().getByRole("button", { name: "Podloga, boja 026" }).waitFor();
    await page().getByRole("button", { name: "Motiv, boja 001" }).waitFor();
    await section(/Pogledajte u svom prostoru/);
    expect(await page().getByRole("button", { name: "Generiraj sliku" }).isEnabled()).toBe(true);
  });

  test("swaps a colour from the chart", async () => {
    await dispatch(Navigate, { location: { page: "order", tileId: moduleId } });
    await page().getByRole("button", { name: "Podloga, boja 026" }).click();
    await page().getByRole("button", { name: "Boja 012", exact: true }).click();
    await page().getByRole("button", { name: "Podloga, boja 012" }).waitFor();

    await page().getByRole("button", { name: "Motiv, boja 001" }).click();
    await page().getByRole("button", { name: "Boja 012", exact: true }).click();
    await page().getByRole("button", { name: "Podloga, boja 001" }).waitFor();
    await page().getByRole("button", { name: "Motiv, boja 012" }).waitFor();
  });

  test("lays the chosen tile over the client's photo", async () => {
    const passThrough = globalThis.fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://openrouter.ai/")
        ? Promise.resolve(
            Response.json({
              data: [{ b64_json: kitchen.toString("base64"), media_type: "image/jpeg" }],
            }),
          )
        : passThrough(url, init),
    );
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const asked: string[] = [];
    bots({
      [VISUALISER]: async (session) => {
        const [message] = session.messages;
        asked.push(message!.content);
        await released;
        await session.tool(GenerateImage, {
          photoId: message!.attachments![0]!.attachmentId,
          tileId: arabesqueId,
          colours: message!.content.match(/^Boje: (.*)$/m)![1]!.split(", "),
          finish: "sjaj",
          samples: ["arabesque.jpg"],
          prompt: "Tile the backsplash between the worktop and the wall cabinets.",
        });
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "order", tileId: arabesqueId } });
      await section(/Pogledajte u svom prostoru/);
      await upload();
      await page().getByRole("button", { name: "Generiraj sliku" }).click();

      await page().getByRole("status").getByText("Slažemo pločice na vaš zid").waitFor();
      release();

      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();
      expect(asked).toEqual([expect.stringMatching(/^Boje: 004$/m)]);
      const [shown] = Object.values((await pageState<State>()).visualisations);
      expect(shown).toMatchObject({ tileId: arabesqueId, colours: ["004"], status: "rendered" });
      const { chatId, imageId } = shown as { chatId: string; imageId: string };
      expect(
        await page().getByRole("img", { name: "Vaš prostor s pločicama" }).getAttribute("src"),
      ).toMatch(new RegExp(`/api/chats/${chatId}/attachments/${imageId}$`));
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test("lays the chosen tile over the sample kitchen without an upload", async () => {
    const passThrough = globalThis.fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://openrouter.ai/")
        ? Promise.resolve(
            Response.json({
              data: [{ b64_json: kitchen.toString("base64"), media_type: "image/jpeg" }],
            }),
          )
        : passThrough(url, init),
    );
    const attached: string[] = [];
    bots({
      [VISUALISER]: async (session) => {
        const [message] = session.messages;
        const photo = message!.attachments![0]!;
        attached.push(photo.mediaType);
        await session.tool(GenerateImage, {
          photoId: photo.attachmentId,
          tileId: arabesqueId,
          colours: ["004"],
          finish: "sjaj",
          samples: ["arabesque.jpg"],
          prompt: "Tile the backsplash between the worktop and the wall cabinets.",
        });
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "order", tileId: arabesqueId } });
      await section(/Pogledajte u svom prostoru/);
      await page().getByRole("button", { name: "Generiraj sliku" }).click();

      await expect
        .poll(async () =>
          page().getByRole("img", { name: "Vaš prostor s pločicama" }).getAttribute("src"),
        )
        .toMatch(/\/api\/chats\/.*\/attachments\//);
      expect(attached).toEqual(["image/jpeg"]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test("tries other colours on the photo it already sent", async () => {
    const passThrough = globalThis.fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://openrouter.ai/")
        ? Promise.resolve(
            Response.json({
              data: [{ b64_json: kitchen.toString("base64"), media_type: "image/jpeg" }],
            }),
          )
        : passThrough(url, init),
    );
    const asked: string[] = [];
    let photoId: string | undefined;
    bots({
      [VISUALISER]: async (session) => {
        for (const message of session.messages) {
          asked.push(message.content);
          photoId = message.attachments?.[0]?.attachmentId ?? photoId;
          await session.tool(GenerateImage, {
            photoId: photoId!,
            tileId: arabesqueId,
            colours: message.content.match(/^Boje: (.*)$/m)![1]!.split(", "),
            finish: "sjaj",
            samples: ["arabesque.jpg"],
            prompt: "Tile the backsplash between the worktop and the wall cabinets.",
          });
        }
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "order", tileId: arabesqueId } });
      await section(/Pogledajte u svom prostoru/);
      await upload();
      await page().getByRole("button", { name: "Generiraj sliku" }).click();
      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();

      await section(/Boje i završna obrada/);
      await page().getByRole("button", { name: "Boja, boja 004" }).click();
      await page().getByRole("button", { name: "Boja 017", exact: true }).click();
      await section(/Pogledajte u svom prostoru/);
      await page().getByRole("button", { name: "Generiraj sliku" }).click();

      await page().getByRole("button", { name: "Vizualizacija 2" }).waitFor();
      expect(asked).toEqual([
        expect.stringMatching(/^Boje: 004$/m),
        expect.stringMatching(/^Boje: 017$/m),
      ]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test("keeps the enquiry's pictures and how long the next one has taken across a reload", async () => {
    const passThrough = globalThis.fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://openrouter.ai/")
        ? Promise.resolve(
            Response.json({
              data: [{ b64_json: kitchen.toString("base64"), media_type: "image/jpeg" }],
            }),
          )
        : passThrough(url, init),
    );
    const held: (() => void)[] = [];
    let photoId: string | undefined;
    bots({
      [VISUALISER]: async (session) => {
        for (const message of session.messages) {
          photoId = message.attachments?.[0]?.attachmentId ?? photoId;
          if (message.content.includes("Boje: 017"))
            await new Promise<void>((resolve) => held.push(resolve));
          await session.tool(GenerateImage, {
            photoId: photoId!,
            tileId: arabesqueId,
            colours: message.content.match(/^Boje: (.*)$/m)![1]!.split(", "),
            finish: "sjaj",
            samples: ["arabesque.jpg"],
            prompt: "Tile the backsplash between the worktop and the wall cabinets.",
          });
        }
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "order", tileId: arabesqueId } });
      await section(/Pogledajte u svom prostoru/);
      await page().getByRole("button", { name: "Generiraj sliku" }).click();
      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();

      await section(/Boje i završna obrada/);
      await page().getByRole("button", { name: "Boja, boja 004" }).click();
      await page().getByRole("button", { name: "Boja 017", exact: true }).click();
      await section(/Pogledajte u svom prostoru/);
      await page().getByRole("button", { name: "Generiraj sliku" }).click();
      await expect.poll(() => held.length).toBe(1);

      await page().reload();
      await section(/Pogledajte u svom prostoru/);
      const working = page()
        .getByRole("status")
        .getByText(/Obično traje do minute · \d+ s/);
      await working.waitFor();
      const [first, second] = Object.values((await pageState<State>()).visualisations);
      expect(second).toMatchObject({ status: "pending", enquiryId: first!.enquiryId });
      expect(await page().evaluate(() => document.cookie)).toContain(
        `plocica_client=${first!.clientId}`,
      );

      held[0]!();
      await page().getByRole("button", { name: "Vizualizacija 2" }).waitFor();
      expect(await working.count()).toBe(0);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test("sends an order with the colours on screen, white included", async () => {
    await dispatch(Navigate, { location: { page: "order", tileId: fishScaleId } });
    await page().getByRole("button", { name: "Boja, boja 012" }).click();
    await page().getByRole("button", { name: "Boja 000", exact: true }).click();
    await section(/Isporuka i kontakt/);
    await page().getByLabel("Adresa dostave").fill("Ilica 1, 10000 Zagreb");
    await page().getByLabel("Ime i prezime").fill("Anna Keller");
    await page().getByLabel("E-mail").fill("anna@example.com");
    await page().getByRole("button", { name: "Pošalji narudžbu" }).click();

    await expect.poll(async () => (await pageState<State>()).location.page).toBe("customer");
    await expect
      .poll(async () => Object.values((await pageState<State>()).sales.enquiries))
      .toMatchObject([{ tileId: fishScaleId, colours: ["000"], finish: "sjaj", areaSqm: 2 }]);
  });

  test("takes an order from the form, with a sample first", async () => {
    await dispatch(Navigate, { location: { page: "order" } });
    await page().getByRole("button", { name: /^Oval/ }).click();
    const next = () => page().getByRole("button", { name: "Sljedeći korak" }).click();
    await summary().getByText("Oval", { exact: true }).waitFor();

    await page().getByRole("radio", { name: "Ravno" }).check();
    await page().getByRole("radio", { name: "mat" }).check();
    await next();
    await next();
    await page().getByLabel("Površina u m²").fill("3");
    await page().getByLabel("Zalijepljeno na mrežice", { exact: false }).check();
    await page().getByLabel("Adresa dostave").fill("Ilica 1, 10000 Zagreb");
    await page().getByLabel("Pošaljite mi prvo uzorak poštom").check();
    await page().getByLabel("Ime i prezime").fill("Anna Keller");
    await page().getByLabel("E-mail").fill("anna@example.com");
    await summary().getByText("Ravno").waitFor();
    await page().getByRole("button", { name: "Pošalji narudžbu" }).click();

    await expect.poll(async () => (await pageState<State>()).location.page).toBe("customer");
    const state = await pageState<State>();
    expect(Object.values(state.sales.enquiries)).toMatchObject([
      {
        tileId: ovalId,
        colours: ["023"],
        finish: "mat",
        layout: "Ravno",
        mesh: true,
        areaSqm: 3,
        address: "Ilica 1, 10000 Zagreb",
      },
    ]);
    expect(Object.values(state.clients.samples)).toMatchObject([{ tileId: ovalId }]);
    await page().getByText("Pakiramo").waitFor();
  });

  test("saves the order as it is filled in and picks it up from its link", async () => {
    await dispatch(Navigate, { location: { page: "order" } });
    await page().getByRole("button", { name: /^Oval/ }).click();
    await expect
      .poll(async () => (await pageState<State>()).location)
      .toEqual({ page: "order", enquiryId: expect.any(String) });
    const { location } = await pageState<State>();
    const enquiryId = location.page === "order" ? location.enquiryId! : "";
    const draft = async () => (await pageState<State>()).sales.drafts[enquiryId];

    await page().getByRole("radio", { name: "mat" }).check();
    await section(/Isporuka i kontakt/);
    const address = page().getByLabel("Adresa dostave");
    await address.fill("Ilica 1, 10000 Zagreb");
    expect(await draft()).toMatchObject({ address: "" });
    await address.blur();
    await expect.poll(draft).toMatchObject({ finish: "mat", address: "Ilica 1, 10000 Zagreb" });

    await section(/Oblik ili motiv/);
    await page()
      .getByRole("button", { name: /^Module/ })
      .click();
    await expect.poll(draft).toMatchObject({ tileId: moduleId });
    expect((await pageState<State>()).location).toEqual(location);

    await page().reload();
    await summary().getByText("Module", { exact: true }).waitFor();
    expect(await address.inputValue()).toBe("Ilica 1, 10000 Zagreb");
    await page().getByLabel("Ime i prezime").fill("Anna Keller");
    await page().getByLabel("E-mail").fill("anna@example.com");
    await page().getByRole("button", { name: "Pošalji narudžbu" }).click();

    await expect.poll(async () => (await pageState<State>()).location.page).toBe("customer");
    const { sales } = await pageState<State>();
    expect(Object.values(sales.enquiries)).toMatchObject([
      { enquiryId, tileId: moduleId, finish: "mat", address: "Ilica 1, 10000 Zagreb" },
    ]);
    expect(sales.drafts).toEqual({});
    expect(await page().getByRole("alert").count()).toBe(0);
  });

  test("leaves an untouched form unsaved", async () => {
    await dispatch(Navigate, { location: { page: "order", tileId: ovalId } });
    await section(/Isporuka i kontakt/);
    await page().getByLabel("Ime i prezime").focus();
    await page().getByLabel("E-mail").focus();
    await page().getByLabel("E-mail").blur();

    expect((await pageState<State>()).location).toEqual({ page: "order", tileId: ovalId });
    expect((await pageState<State>()).sales.drafts).toEqual({});
  });

  test("starts a new order once the last one is saved", async () => {
    await dispatch(Navigate, { location: { page: "order", tileId: ovalId } });
    await page().getByRole("radio", { name: "mat" }).check();
    await expect
      .poll(async () => (await pageState<State>()).location)
      .toEqual({ page: "order", enquiryId: expect.any(String) });

    await page().getByRole("link", { name: "Narudžba", exact: true }).click();
    await page().getByText("Sažetak se ispunjava kad odaberete oblik ili motiv.").waitFor();
    expect((await pageState<State>()).location).toEqual({ page: "order" });
  });

  test("shows the order form's choices in the client's room", async () => {
    const passThrough = globalThis.fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://openrouter.ai/")
        ? Promise.resolve(
            Response.json({
              data: [{ b64_json: kitchen.toString("base64"), media_type: "image/jpeg" }],
            }),
          )
        : passThrough(url, init),
    );
    const asked: string[] = [];
    bots({
      [VISUALISER]: async (session) => {
        const [message] = session.messages;
        asked.push(message!.content);
        await session.tool(GenerateImage, {
          photoId: message!.attachments![0]!.attachmentId,
          tileId: ovalId,
          colours: ["023"],
          finish: "mat",
          samples: ["oval.jpg"],
          prompt: "Tile the backsplash between the worktop and the wall cabinets.",
        });
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "order", tileId: ovalId } });
      await page().getByRole("radio", { name: "Ravno" }).check();
      await page().getByRole("radio", { name: "mat" }).check();
      await page()
        .getByRole("button", { name: /Pogledajte u svom prostoru/ })
        .click();
      await upload();
      await page().getByRole("button", { name: "Generiraj sliku" }).click();

      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();
      expect(asked).toEqual([expect.stringContaining("Oval")]);
      expect(asked[0]).toMatch(/^Boje: 023$/m);
      expect(asked[0]).toMatch(/obrada: mat$/m);
      expect(asked[0]).toMatch(/^Slaganje: Ravno$/m);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
