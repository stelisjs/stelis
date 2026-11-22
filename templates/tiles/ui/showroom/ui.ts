import {
  defineUiHandler,
  uiCommand,
  uiEvent,
  type UiHandlerContext,
} from "stelisjs/events";
import { z } from "zod";
import { SpremiUpit, PosaljiUpit } from "../../commands/commands.ts";
import { NacrtUpita, ObrazacUpita, Id } from "../../events/schema.ts";
import { closeEnquiry } from "./visitor.ts";

export const Location = z.discriminatedUnion("page", [
  z.object({ page: z.literal("home") }),
  z.object({
    page: z.literal("order"),
    enquiryId: Id.optional(),
    tileId: Id.optional(),
  }),
  z.object({ page: z.literal("customer"), customerId: Id }),
  z.object({ page: z.literal("quote"), quoteId: Id }),
]);
export type Location = z.infer<typeof Location>;

export const Navigate = uiCommand("Navigate", z.object({ location: Location }));
export const SaveDraft = uiCommand("SaveDraft", NacrtUpita);
export const SendEnquiry = uiCommand("SendEnquiry", ObrazacUpita);
export const DismissError = uiCommand("DismissError", z.object({}));

export const Navigated = uiEvent("Navigated", z.object({ location: Location }));
export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ reason: z.string() }),
);
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));

function route(path: string) {
  const [page, id] = path.replace(/^\//, "").split("/");
  switch (page) {
    case "narudzba":
      return { page: "order", enquiryId: id };
    case "klijenti":
      return { page: "customer", customerId: id };
    case "ponude":
      return { page: "quote", quoteId: id };
    default:
      return { page: "home" };
  }
}

export function parsePath(path: string): Location {
  const parsed = Location.safeParse(route(path));
  return parsed.success ? parsed.data : { page: "home" };
}

export function pathOf(location: Location): string {
  switch (location.page) {
    case "home":
      return "/";
    case "order":
      return location.enquiryId
        ? `/narudzba/${location.enquiryId}`
        : "/narudzba";
    case "customer":
      return `/klijenti/${location.customerId}`;
    case "quote":
      return `/ponude/${location.quoteId}`;
  }
}

async function placed<Result>(
  sendCommand: UiHandlerContext["sendCommand"],
  command: Parameters<UiHandlerContext["sendCommand"]>[0],
): Promise<Result> {
  const outcome = await sendCommand(command);
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? `The request is ${outcome.status}.`);
  }
  return outcome.result as Result;
}

export const navigate = defineUiHandler({
  trigger: Navigate,
  handler: async ({ payload }, { emit }) => {
    await emit(Navigated.create(payload));
  },
});

export const saveDraft = defineUiHandler({
  trigger: SaveDraft,
  handler: async ({ payload }, { sendCommand, emit }) => {
    await emit(
      Navigated.create({
        location: { page: "order", enquiryId: payload.upitId },
      }),
    );
    closeEnquiry();
    await placed(sendCommand, SpremiUpit.create(payload));
  },
});

export const sendEnquiry = defineUiHandler({
  trigger: SendEnquiry,
  handler: async ({ payload }, { sendCommand, emit }) => {
    const { klijentId: customerId } = await placed<{ klijentId: string }>(
      sendCommand,
      PosaljiUpit.create(payload),
    );
    closeEnquiry();
    await emit(
      Navigated.create({ location: { page: "customer", customerId } }),
    );
  },
});

export const dismissError = defineUiHandler({
  trigger: DismissError,
  handler: async (_, { emit }) => {
    await emit(ErrorDismissed.create({}));
  },
});
