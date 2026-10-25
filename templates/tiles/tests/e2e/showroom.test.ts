import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import { bots, dispatch, page, pageState } from "stelisjs/testing";
import { GenerateImage } from "../../commands/commands.ts";
import { VISUALISER } from "../../events/schema.ts";
import { arabesqueId, fishScaleId, moduleId } from "../../seedData.ts";
import type { State } from "../../ui/showroom/state.ts";
import { Navigate } from "../../ui/showroom/ui.ts";

const kitchen = await readFile(
  new URL("../../ui/showroom/images/arabesque-kuhinja.jpg", import.meta.url),
);

const panel = () => page().getByRole("complementary", { name: "Vaš odabir" });

async function upload() {
  await page()
    .getByLabel("Učitajte svoju fotografiju")
    .setInputFiles({ name: "kuhinja.jpg", mimeType: "image/jpeg", buffer: kitchen });
}

describe("the showroom", () => {
  test("shows the visualiser on a sample kitchen until the client uploads a photo", async () => {
    expect(
      await page().getByRole("img", { name: "Vaš prostor prije" }).getAttribute("src"),
    ).toMatch(/primjer-prije/);
    expect(
      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).getAttribute("src"),
    ).toMatch(/primjer-poslije/);
    await page().getByText("izrađen pomoću umjetne inteligencije").waitFor();
    await panel()
      .getByRole("button", { name: /^Module/ })
      .waitFor();

    await upload();
    await page().getByRole("img", { name: "Vaša fotografija" }).waitFor();
    expect(await page().getByRole("img", { name: "Vaš prostor s pločicama" }).count()).toBe(0);
    expect(await page().getByText("izrađen pomoću umjetne inteligencije").count()).toBe(0);
  });

  test("shows a shape's details from the catalogue and tries it on", async () => {
    await page()
      .locator("#kolekcije")
      .getByRole("button", { name: /^Module/ })
      .click();
    const sheet = page().getByRole("dialog", { name: "Module" });
    await sheet.getByText("Shema slaganja").waitFor();
    await sheet.getByRole("button", { name: "Isprobajte u svom prostoru" }).click();

    await expect
      .poll(async () => (await pageState<State>()).location)
      .toEqual({ page: "tile", tileId: moduleId });
    expect(await sheet.count()).toBe(0);
    await panel().getByText("Module", { exact: true }).waitFor();
  });

  test("picks a shape with its default colours already chosen", async () => {
    await page().getByRole("button", { name: "Isprobajte u svom prostoru" }).first().click();
    await upload();
    await panel()
      .getByRole("button", { name: /^Module/ })
      .click();
    await expect
      .poll(async () => (await pageState<State>()).location)
      .toEqual({ page: "tile", tileId: moduleId });

    await page().getByRole("button", { name: "Podloga, boja 026" }).waitFor();
    await page().getByRole("button", { name: "Motiv, boja 001" }).waitFor();
    expect(await page().getByRole("button", { name: "Prikaži u mom prostoru" }).isEnabled()).toBe(
      true,
    );
  });

  test("swaps a colour from the chart", async () => {
    await dispatch(Navigate, { location: { page: "tile", tileId: moduleId } });
    await upload();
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
      await dispatch(Navigate, { location: { page: "tile", tileId: arabesqueId } });
      await upload();
      await page().getByRole("button", { name: "Prikaži u mom prostoru" }).click();

      await page().getByRole("status").getByText("Slažemo pločice na vaš zid").waitFor();
      release();

      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();
      expect(asked).toEqual([expect.stringMatching(/^Boje: 004$/m)]);
      const [chatId, room] = Object.entries((await pageState<State>()).rooms)[0]!;
      const image = room.messages.find((message) => message.from === "studio")!.files[0]!;
      expect(
        await page().getByRole("img", { name: "Vaš prostor s pločicama" }).getAttribute("src"),
      ).toMatch(new RegExp(`/api/chats/${chatId}/attachments/${image.attachmentId}$`));
      await page().getByRole("button", { name: "Zatražite ponudu" }).click();
      await expect
        .poll(async () => (await pageState<State>()).location)
        .toEqual({ page: "enquiry", tileId: arabesqueId });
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
      await dispatch(Navigate, { location: { page: "tile", tileId: arabesqueId } });
      await page().getByRole("button", { name: "Prikaži u mom prostoru" }).click();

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
      await dispatch(Navigate, { location: { page: "tile", tileId: arabesqueId } });
      await upload();
      await page().getByRole("button", { name: "Prikaži u mom prostoru" }).click();
      await page().getByRole("img", { name: "Vaš prostor s pločicama" }).waitFor();

      await page().getByRole("button", { name: "Boja, boja 004" }).click();
      await page().getByRole("button", { name: "Boja 017", exact: true }).click();
      await page().getByRole("button", { name: "Prikaži s ovim odabirom" }).click();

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

  test("sends an enquiry with the colours on screen, white included", async () => {
    await dispatch(Navigate, { location: { page: "tile", tileId: fishScaleId } });
    await upload();
    await page().getByRole("button", { name: "Boja, boja 012" }).click();
    await page().getByRole("button", { name: "Boja 000", exact: true }).click();
    await dispatch(Navigate, { location: { page: "enquiry", tileId: fishScaleId } });
    await page().getByLabel("Ime i prezime").fill("Anna Keller");
    await page().getByLabel("E-mail").fill("anna@example.com");
    await page().getByRole("button", { name: "Zatraži ponudu" }).click();

    await expect.poll(async () => (await pageState<State>()).location.page).toBe("customer");
    await expect
      .poll(async () => Object.values((await pageState<State>()).ledger.enquiries))
      .toMatchObject([{ tileId: fishScaleId, colours: ["000"], finish: "sjaj", areaSqm: 2 }]);
  });
});
