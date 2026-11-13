import { describe, expect, test } from "vitest";
import { SendChatMessage } from "stelisjs/events";
import { app, bots, dispatch, expectProjection, expectRejected, state } from "stelisjs/testing";
import { TOOLS } from "../bots/assistant.ts";
import config from "../config.ts";
import {
  ReadStudio,
  ZaprimiZalihu,
  ZatraziUzorak,
  IzmijeniKlijenta,
  IzmijeniMaterijal,
  IzmijeniPlocicu,
} from "../commands/commands.ts";
import { catalogue } from "../projections/catalogue.ts";
import { clients, type Klijenti } from "../projections/clients.ts";
import { ASSISTANT } from "../events/schema.ts";
import { arabesqueId, clayId, ovalVrstaId } from "../seedData.ts";
import { assistantBot } from "../ui/studio/chat.ts";
import { initial, reduce, StoreEvent } from "../ui/studio/state.ts";

const anna = { ime: "Anna Keller", email: "anna@example.com" };

describe("hand edits", () => {
  test("changes a client's name and email", async () => {
    const { klijentId: customerId } = await dispatch(ZatraziUzorak, {
      ...anna,
      plocicaId: arabesqueId,
    });
    await dispatch(IzmijeniKlijenta, { klijentId: customerId, email: "Anna@Keller.Studio" });
    expectProjection(clients, {
      klijenti: {
        [customerId]: { ime: "Anna Keller", email: "anna@keller.studio" },
      },
    });

    const other = await dispatch(ZatraziUzorak, {
      ime: "Ben Ito",
      email: "ben@example.com",
      plocicaId: arabesqueId,
    });
    await expectRejected(
      IzmijeniKlijenta,
      { klijentId: other.klijentId, email: "anna@keller.studio" },
      "Another klijent already uses this email address.",
    );
  });

  test("adds a delivery to stock and keeps it through a material edit", async () => {
    await dispatch(ZaprimiZalihu, { materijalId: clayId, kolicina: 22.5 });
    await dispatch(IzmijeniMaterijal, { materijalId: clayId, poKomadu: { [ovalVrstaId]: 0.4 } });
    expect(state(catalogue).materijali[clayId]).toMatchObject({
      naziv: "Glina za kameninu",
      naStanju: 262.5,
      uUpotrebi: 0,
      poKomadu: { [ovalVrstaId]: 0.4 },
    });
    await expectRejected(
      IzmijeniMaterijal,
      { materijalId: clayId, poKomadu: { [clayId]: 1 } },
      "Vrsta not found.",
    );
  });

  test("edits a tile's listing", async () => {
    await dispatch(IzmijeniPlocicu, {
      plocicaId: arabesqueId,
      cijene: [{ brojBoja: 1, cijenaPoM2: 320 }],
    });
    expectProjection(catalogue, {
      plocice: {
        [arabesqueId]: {
          cijene: [{ brojBoja: 1, cijenaPoM2: 320 }],
          dimenzije: "14,5 × 14,5 cm, debljina 0,8 cm",
          povucena: false,
        },
      },
    });
  });
});

describe("the assistant", () => {
  test("serves every tool it is given", () => {
    expect(config.mcp.tools).toEqual(expect.arrayContaining(TOOLS));
    for (const tool of TOOLS) {
      expect(Object.values(config.commands)).toContain(tool);
      expect(config.handlers.some((handler) => handler.trigger === tool)).toBe(true);
    }
  });

  test("makes the change the owner asks for in chat and shows it in the studio", async () => {
    const { klijentId: customerId } = await dispatch(ZatraziUzorak, {
      ...anna,
      plocicaId: arabesqueId,
    });
    bots({
      [ASSISTANT]: async (session) => {
        const read = await session.tool(ReadStudio, {});
        if (!("result" in read)) {
          throw new Error("ReadStudio returned no records.");
        }
        const { klijenti: customers } = read.result as unknown as Klijenti;
        const client = Object.values(customers).find((customer) => customer.ime === anna.ime)!;
        await session.tool(IzmijeniKlijenta, {
          klijentId: client.klijentId,
          email: "anna@keller.studio",
        });
        await session.say("Anna Keller's email is now anna@keller.studio.");
      },
    });

    await dispatch(SendChatMessage, {
      bot: ASSISTANT,
      content: "Anna Keller's email is anna@keller.studio now",
    });
    await app().settled();

    expect(state(clients).klijenti[customerId]).toMatchObject({
      email: "anna@keller.studio",
    });
    const studio = app().log.reduce((folded, envelope) => {
      const event = StoreEvent.safeParse(envelope);
      return event.success ? reduce(folded, event.data, envelope) : folded;
    }, initial);
    const chat = assistantBot(studio.chat);
    expect(chat.thinking).toBe(false);
    expect(
      chat.entries.map(({ from, text, tool }) => ({
        from,
        text,
        tool: tool?.name,
      })),
    ).toEqual([
      {
        from: "user",
        text: "Anna Keller's email is anna@keller.studio now",
        tool: undefined,
      },
      { from: "tool", text: expect.any(String), tool: "ReadStudio" },
      { from: "tool", text: expect.any(String), tool: "IzmijeniKlijenta" },
      {
        from: "bot",
        text: "Anna Keller's email is now anna@keller.studio.",
        tool: undefined,
      },
    ]);
    expect(chat.entries.filter((entry) => entry.tool).map((entry) => entry.tool!.status)).toEqual([
      "done",
      "done",
    ]);
  });
});
