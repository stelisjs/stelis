import { defineUiHandler, uiCommand, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { Id } from "../../events/schema.ts";

export const Location = z.discriminatedUnion("view", [
  z.object({ view: z.literal("enquiries"), enquiryId: Id.optional() }),
  z.object({ view: z.literal("clients"), customerId: Id.optional() }),
  z.object({ view: z.literal("production") }),
  z.object({ view: z.literal("components") }),
  z.object({ view: z.literal("inventory") }),
  z.object({ view: z.literal("catalogue") }),
]);
export type Location = z.infer<typeof Location>;
export type View = Location["view"];

export const VIEWS: View[] = [
  "enquiries",
  "clients",
  "production",
  "components",
  "inventory",
  "catalogue",
];

export const VIEW_NAMES: Record<View, string> = {
  enquiries: "Upiti",
  clients: "Klijenti",
  production: "Proizvodnja",
  components: "Komponente",
  inventory: "Skladište",
  catalogue: "Katalog",
};

export const Navigate = uiCommand("Navigate", z.object({ location: Location }));
export const DismissError = uiCommand("DismissError", z.object({}));

export const Navigated = uiEvent("Navigated", z.object({ location: Location }));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));

export function parseHash(hash: string): Location {
  const [view, id] = hash.replace(/^#\/?/, "").split("/");
  const parsed = Location.safeParse(
    view === "enquiries"
      ? { view, enquiryId: id }
      : view === "clients"
        ? { view, customerId: id }
        : { view },
  );
  return parsed.success ? parsed.data : { view: "enquiries" };
}

export function hashOf(location: Location): string {
  const id =
    location.view === "enquiries"
      ? location.enquiryId
      : location.view === "clients"
        ? location.customerId
        : undefined;
  return `#/${location.view}${id ? `/${id}` : ""}`;
}

export const navigate = defineUiHandler({
  trigger: Navigate,
  handler: async ({ payload }, { emit }) => {
    await emit(Navigated.create(payload));
  },
});

export const dismissError = defineUiHandler({
  trigger: DismissError,
  handler: async (_, { emit }) => {
    await emit(ErrorDismissed.create({}));
  },
});
