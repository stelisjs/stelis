import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import { bots, dispatch, page, pageState } from "stelisjs/testing";
import { GenerateImage } from "../../commands/commands.ts";
import { VISUALISER } from "../../events/schema.ts";
import { arabesqueId, fishScaleId, moduleId } from "../../seedData.ts";
import type { State } from "../../ui/shop/state.ts";
import { Navigate } from "../../ui/shop/ui.ts";

const kitchen = await readFile(
  new URL("../../ui/shop/images/arabesque-kuhinja.jpg", import.meta.url),
);

async function upload() {
  await page()
    .getByLabel("Fotografija prostora")
    .setInputFiles({ name: "kuhinja.jpg", mimeType: "image/jpeg", buffer: kitchen });
}

describe("the showroom", () => {
  test("asks for a photo before anything else", async () => {
    await page().getByText("Povucite fotografiju kuhinje ovdje").waitFor();
    expect(
      await page()
        .getByRole("button", { name: /^Module/ })
        .count(),
    ).toBe(0);

    await upload();
    await page().getByRole("img", { name: "Vaša fotografija" }).waitFor();
    await page()
      .getByRole("button", { name: /^Module/ })
      .waitFor();
  });

  test("picks a shape with its default colours already chosen", async () => {
    await upload();
    await page()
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
          prompt: "Tile the backsplash between the worktop and the wall cabinets.",
        });
        await session.say("Pločice smo postavili na zid iznad radne ploče.");
      },
    });
    try {
      await dispatch(Navigate, { location: { page: "tile", tileId: arabesqueId } });
      await upload();
      await page().getByRole("button", { name: "Prikaži u mom prostoru" }).click();

      await page().getByRole("status").getByText("Slažemo pločice na vaš zid").waitFor();
      release();

      await page().getByText("Pločice smo postavili na zid iznad radne ploče.").waitFor();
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
