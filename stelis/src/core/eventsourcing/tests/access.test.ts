import { expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  CommandHandled,
  CommandRejected,
} from "../../system/events/stelis-events.js";
import { FULL_ACCESS, roleAccess } from "../services/access.js";
import { command, query } from "../definitions/command.js";
import { event, type Envelope } from "../definitions/event.js";

const RecipeAdded = event("RecipeAdded", z.object({ title: z.string() }));
const AddRecipe = command("AddRecipe", z.object({ title: z.string() }));
const DeleteRecipe = command("DeleteRecipe", z.object({ title: z.string() }));
const ReadCookbook = query("ReadCookbook", z.object({}));

const entry = (type: string, payload: unknown = {}) =>
  ({ type, payload }) as Envelope;

test("a role allows only the names it lists", () => {
  const owner = roleAccess("owner", [AddRecipe, RecipeAdded, ReadCookbook]);

  expect(owner.role).toBe("owner");
  expect(owner.allows("AddRecipe")).toBe(true);
  expect(owner.allows("ReadCookbook")).toBe(true);
  expect(owner.allows("DeleteRecipe")).toBe(false);
  expect(owner.reads(entry("RecipeAdded"))).toBe(true);
  expect(owner.reads(entry("DeleteRecipe"))).toBe(false);
});

test("a role reads the end of a command it may send, and not of another", () => {
  const owner = roleAccess("owner", [AddRecipe]);
  const ended = (name: string) =>
    entry(CommandHandled.name, { commandId: "c1", command: name });

  expect(owner.reads(ended(AddRecipe.name))).toBe(true);
  expect(
    owner.reads(entry(CommandRejected.name, { command: AddRecipe.name })),
  ).toBe(true);
  expect(owner.reads(ended(DeleteRecipe.name))).toBe(false);
});

test("full access has no role and allows everything", () => {
  expect(FULL_ACCESS.role).toBeUndefined();
  expect(FULL_ACCESS.allows("DeleteRecipe")).toBe(true);
  expect(FULL_ACCESS.reads(entry("anything"))).toBe(true);
});
