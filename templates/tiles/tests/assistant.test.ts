import { describe, expect, test } from "vitest";
import { SendChatMessage } from "stelisjs/events";
import { app, bots, dispatch, expectProjection, expectRejected, state } from "stelisjs/testing";
import { TOOLS } from "../bots/assistant.ts";
import config from "../config.ts";
import {
  CountStock,
  ReadStudio,
  ReceiveStock,
  RequestSample,
  UpdateCustomer,
  UpdateMaterial,
  UpdateTile,
} from "../commands/commands.ts";
import { catalogue } from "../projections/catalogue.ts";
import { clients, type Clients } from "../projections/clients.ts";
import { ASSISTANT } from "../events/schema.ts";
import { arabesqueId, clayId, matteGlazeId } from "../seedData.ts";
import { assistantBot } from "../ui/studio/chat.ts";
import { initial, reduce, StoreEvent } from "../ui/studio/state.ts";

const anna = { name: "Anna Keller", email: "anna@example.com" };

describe("hand edits", () => {
  test("changes a client's name and email", async () => {
    const { customerId } = await dispatch(RequestSample, {
      ...anna,
      tileId: arabesqueId,
    });
    await dispatch(UpdateCustomer, { customerId, email: "Anna@Keller.Studio" });
    expectProjection(clients, {
      customers: {
        [customerId]: { name: "Anna Keller", email: "anna@keller.studio" },
      },
    });

    const other = await dispatch(RequestSample, {
      name: "Ben Ito",
      email: "ben@example.com",
      tileId: arabesqueId,
    });
    await expectRejected(
      UpdateCustomer,
      { customerId: other.customerId, email: "anna@keller.studio" },
      "Tu e-mail adresu već koristi drugi klijent.",
    );
  });

  test("sets stock to a counted figure and keeps it through a material edit", async () => {
    await dispatch(CountStock, { materialId: clayId, onHand: 212.5 });
    await dispatch(ReceiveStock, { materialId: clayId, quantity: 50 });
    await dispatch(UpdateMaterial, { materialId: clayId, reorderLevel: 120 });
    expectProjection(catalogue, {
      materials: {
        [clayId]: { name: "Glina za kameninu", onHand: 262.5, reorderLevel: 120 },
      },
    });
  });

  test("edits a tile's listing", async () => {
    await dispatch(UpdateTile, {
      tileId: arabesqueId,
      pricing: [{ colours: 1, pricePerSqm: 320 }],
      glazeId: matteGlazeId,
    });
    expectProjection(catalogue, {
      tiles: {
        [arabesqueId]: {
          pricing: [{ colours: 1, pricePerSqm: 320 }],
          glazeId: matteGlazeId,
          size: "14,5 × 14,5 cm, debljina 0,8 cm",
          retired: false,
        },
      },
    });
    await expectRejected(
      UpdateTile,
      { tileId: arabesqueId, clayId: arabesqueId },
      "Taj materijal ne postoji.",
    );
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
    const { customerId } = await dispatch(RequestSample, {
      ...anna,
      tileId: arabesqueId,
    });
    bots({
      [ASSISTANT]: async (session) => {
        const read = await session.tool(ReadStudio, {});
        if (!("result" in read)) throw new Error("ReadStudio returned no records.");
        const { customers } = read.result as unknown as Clients;
        const client = Object.values(customers).find((customer) => customer.name === anna.name)!;
        await session.tool(UpdateCustomer, {
          customerId: client.customerId,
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

    expect(state(clients).customers[customerId]).toMatchObject({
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
      { from: "tool", text: expect.any(String), tool: "UpdateCustomer" },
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
