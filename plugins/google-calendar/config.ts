import { definePlugin } from "stelisjs";
import * as events from "./events.js";
import * as commands from "./commands.js";
import type { GoogleCalendarOptions } from "./options.js";
import {
  createConnectHandler,
  createDisconnectHandler,
  createReadConsentUrlHandler,
} from "./handlers/connect.js";
import { createReadEventsHandler } from "./handlers/readEvents.js";

export * from "./events.js";
export * from "./commands.js";
export * from "./schemas.js";
export type { GoogleCalendarOptions } from "./options.js";

export function createGoogleCalendarPlugin(options: GoogleCalendarOptions = {}) {
  return definePlugin({
    name: "google-calendar",
    description: "Read the events of a connected Google Calendar",
    icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#1a73e8"/><rect x="11" y="12" width="26" height="25" rx="3" fill="#fff"/><rect x="11" y="12" width="26" height="8" rx="3" fill="#d2e3fc"/><rect x="11" y="17" width="26" height="3" fill="#d2e3fc"/><rect x="16" y="24" width="5" height="5" fill="#1a73e8"/><rect x="24" y="24" width="5" height="5" fill="#1a73e8"/><rect x="16" y="31" width="5" height="3" fill="#1a73e8"/></svg>')}`,
    userSettings: events.SettingsChanged,
    events,
    commands,
    handlers: [
      createReadConsentUrlHandler(options),
      createConnectHandler(options),
      createDisconnectHandler(),
      createReadEventsHandler(options),
    ],
  });
}

export default createGoogleCalendarPlugin();
