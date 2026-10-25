import { defineUiHandler, uiCommand, uiEvent, type UiHandlerContext } from "stelisjs/events";
import { z } from "zod";
import { RequestSample, SubmitEnquiry } from "../../commands/commands.ts";
import { EnquiryForm, Id, SampleForm } from "../../events/schema.ts";

export const Location = z.discriminatedUnion("page", [
  z.object({ page: z.literal("catalogue") }),
  z.object({ page: z.literal("process") }),
  z.object({ page: z.literal("shapes"), tileId: Id.optional() }),
  z.object({ page: z.literal("tile"), tileId: Id }),
  z.object({ page: z.literal("enquiry"), tileId: Id }),
  z.object({ page: z.literal("customer"), customerId: Id }),
  z.object({ page: z.literal("quote"), quoteId: Id }),
]);
export type Location = z.infer<typeof Location>;

export const Navigate = uiCommand("Navigate", z.object({ location: Location }));
export const SendSampleRequest = uiCommand("SendSampleRequest", SampleForm);
export const SendEnquiry = uiCommand("SendEnquiry", EnquiryForm);
export const DismissError = uiCommand("DismissError", z.object({}));

export const Navigated = uiEvent("Navigated", z.object({ location: Location }));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));

function route(hash: string) {
  const [page, id, step] = hash.replace(/^#\/?/, "").split("/");
  switch (page) {
    case "plocice":
      return { page: step === "upit" ? "enquiry" : "tile", tileId: id };
    case "klijenti":
      return { page: "customer", customerId: id };
    case "ponude":
      return { page: "quote", quoteId: id };
    case "proces":
      return { page: "process" };
    case "odabir":
      return { page: "shapes", tileId: id || undefined };
    default:
      return { page: "catalogue" };
  }
}

export function parseHash(hash: string): Location {
  const parsed = Location.safeParse(route(hash));
  return parsed.success ? parsed.data : { page: "catalogue" };
}

export function hashOf(location: Location): string {
  switch (location.page) {
    case "catalogue":
      return "#/";
    case "process":
      return "#/proces";
    case "shapes":
      return location.tileId ? `#/odabir/${location.tileId}` : "#/odabir";
    case "tile":
      return `#/plocice/${location.tileId}`;
    case "enquiry":
      return `#/plocice/${location.tileId}/upit`;
    case "customer":
      return `#/klijenti/${location.customerId}`;
    case "quote":
      return `#/ponude/${location.quoteId}`;
  }
}

async function placed<Result>(
  send: UiHandlerContext["send"],
  command: Parameters<UiHandlerContext["send"]>[0],
): Promise<Result> {
  const outcome = await send(command, { await: true });
  if (outcome.status !== "done")
    throw new Error(outcome.reason ?? `The request is ${outcome.status}.`);
  return outcome.result as Result;
}

export const navigate = defineUiHandler({
  trigger: Navigate,
  handler: async ({ payload }, { emit }) => {
    await emit(Navigated.create(payload));
  },
});

export const sendSampleRequest = defineUiHandler({
  trigger: SendSampleRequest,
  handler: async ({ payload }, { send, emit }) => {
    const { customerId } = await placed<{ customerId: string }>(
      send,
      RequestSample.create(payload),
    );
    await emit(Navigated.create({ location: { page: "customer", customerId } }));
  },
});

export const sendEnquiry = defineUiHandler({
  trigger: SendEnquiry,
  handler: async ({ payload }, { send, emit }) => {
    const { customerId } = await placed<{ customerId: string }>(
      send,
      SubmitEnquiry.create(payload),
    );
    await emit(Navigated.create({ location: { page: "customer", customerId } }));
  },
});

export const dismissError = defineUiHandler({
  trigger: DismissError,
  handler: async (_, { emit }) => {
    await emit(ErrorDismissed.create({}));
  },
});
