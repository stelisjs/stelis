import {
  defineUiHandler,
  uiCommand,
  uiEvent,
  type UiHandlerContext,
} from "stelisjs/events";
import { z } from "zod";
import {
  Connect,
  Disconnect,
  ReadConsentUrl,
  ReadEvents,
} from "stelisjs/plugins/google-calendar/commands";
import { Calendar } from "stelisjs/plugins/google-calendar/schemas";
import { Id } from "../../events/schema.ts";
import { HiddenTasks, isoOf } from "./calendarTasks.ts";
import { PLAN_DAYS, PlanSettings } from "./productionMock.ts";
import { Colour } from "./schemes.ts";

export const Section = z.enum(["employees", "appearance"]);
export type Section = z.infer<typeof Section>;

export const Location = z.discriminatedUnion("view", [
  z.object({ view: z.literal("enquiries"), enquiryId: Id.optional() }),
  z.object({ view: z.literal("clients"), customerId: Id.optional() }),
  z.object({ view: z.literal("plan") }),
  z.object({ view: z.literal("calendar") }),
  z.object({ view: z.literal("inventory") }),
  z.object({ view: z.literal("catalogue") }),
  z.object({ view: z.literal("settings"), section: Section }),
]);
export type Location = z.infer<typeof Location>;
export type View = Location["view"];

export const VIEWS: View[] = [
  "enquiries",
  "clients",
  "plan",
  "calendar",
  "inventory",
  "catalogue",
  "settings",
];

export const VIEW_NAMES: Record<View, string> = {
  enquiries: "Upiti",
  clients: "Klijenti",
  plan: "Plan",
  calendar: "Kalendar",
  inventory: "Skladište",
  catalogue: "Katalog",
  settings: "Postavke",
};

export const SECTIONS: Section[] = ["employees", "appearance"];

export const SECTION_NAMES: Record<Section, string> = {
  employees: "Zaposlenici",
  appearance: "Izgled",
};

export const Navigate = uiCommand("Navigate", z.object({ location: Location }));
export const DismissError = uiCommand("DismissError", z.object({}));
export const FilterCalendar = uiCommand(
  "FilterCalendar",
  z.object({ hidden: HiddenTasks }),
);
export const ChangePlanSettings = uiCommand(
  "ChangePlanSettings",
  z.object({ settings: PlanSettings }),
);
export const ChangeColour = uiCommand(
  "ChangeColour",
  z.object({ colour: Colour }),
);
export const RefreshCalendar = uiCommand("RefreshCalendar", z.object({}));
export const ConnectGoogle = uiCommand("ConnectGoogle", z.object({}));
export const FinishGoogleConnect = uiCommand(
  "FinishGoogleConnect",
  z.object({
    state: z.string(),
    code: z.string().optional(),
    error: z.string().optional(),
  }),
);
export const DisconnectGoogle = uiCommand("DisconnectGoogle", z.object({}));

export const Navigated = uiEvent("Navigated", z.object({ location: Location }));
export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ reason: z.string() }),
);
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));
export const CalendarFiltered = uiEvent(
  "CalendarFiltered",
  z.object({ hidden: HiddenTasks }),
);
export const PlanSettingsChanged = uiEvent(
  "PlanSettingsChanged",
  z.object({ settings: PlanSettings }),
);
export const ColourChanged = uiEvent(
  "ColourChanged",
  z.object({ colour: Colour }),
);
export const GoogleCalendarRead = uiEvent(
  "GoogleCalendarRead",
  z.object({ calendar: Calendar.nullable() }),
);

export function parseHash(hash: string): Location {
  const [view, id] = hash.replace(/^#\/?/, "").split("/");
  const parsed = Location.safeParse(
    view === "enquiries"
      ? { view, enquiryId: id }
      : view === "clients"
        ? { view, customerId: id }
        : view === "settings"
          ? { view, section: id ?? SECTIONS[0] }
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
        : location.view === "settings"
          ? location.section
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

export const filterCalendar = defineUiHandler({
  trigger: FilterCalendar,
  handler: async ({ payload }, { emit }) => {
    await emit(CalendarFiltered.create(payload));
  },
});

export const changePlanSettings = defineUiHandler({
  trigger: ChangePlanSettings,
  handler: async ({ payload }, { emit }) => {
    await emit(PlanSettingsChanged.create(payload));
  },
});

export const changeColour = defineUiHandler({
  trigger: ChangeColour,
  handler: async ({ payload }, { emit }) => {
    await emit(ColourChanged.create(payload));
  },
});

export const refreshCalendar = defineUiHandler({
  trigger: RefreshCalendar,
  handler: async (_, { emit, query }) => readGoogle(query, emit),
});

const GOOGLE_STATE = "plocica_google_state";
const redirectUri = () => `${window.location.origin}/`;

async function sent(
  sendCommand: UiHandlerContext["sendCommand"],
  command: Parameters<UiHandlerContext["sendCommand"]>[0],
) {
  const outcome = await sendCommand(command);
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? `The request is ${outcome.status}.`);
  }
}

async function readGoogle(
  query: UiHandlerContext["query"],
  emit: UiHandlerContext["emit"],
) {
  const { calendar } = await query(
    ReadEvents.create({ from: isoOf(1), to: isoOf(PLAN_DAYS + 1) }),
  );
  await emit(GoogleCalendarRead.create({ calendar }));
}

export const connectGoogle = defineUiHandler({
  trigger: ConnectGoogle,
  handler: async (_, { query }) => {
    const state = crypto.randomUUID();
    const { url } = await query(
      ReadConsentUrl.create({ redirectUri: redirectUri(), state }),
    );
    sessionStorage.setItem(GOOGLE_STATE, state);
    window.location.assign(url);
  },
});

export const finishGoogleConnect = defineUiHandler({
  trigger: FinishGoogleConnect,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const expected = sessionStorage.getItem(GOOGLE_STATE);
    sessionStorage.removeItem(GOOGLE_STATE);
    if (payload.state !== expected) {
      throw new Error("The Google sign-in did not start here.");
    }
    if (!payload.code) {
      throw new Error(`Google refused the connection: ${payload.error}.`);
    }
    await sent(
      sendCommand,
      Connect.create({ code: payload.code, redirectUri: redirectUri() }),
    );
    await emit(Navigated.create({ location: { view: "calendar" } }));
  },
});

export const disconnectGoogle = defineUiHandler({
  trigger: DisconnectGoogle,
  handler: async (_, { emit, query, sendCommand }) => {
    await sent(sendCommand, Disconnect.create({}));
    await readGoogle(query, emit);
  },
});
