import { command, query } from "stelisjs/events";
import { z } from "zod";
import { Calendar, Day } from "./schemas.js";

export const ReadConsentUrl = query(
  "google-calendar.ReadConsentUrl",
  z.object({ redirectUri: z.url(), state: z.string() }),
  { result: z.object({ url: z.url() }) },
);

export const Connect = command(
  "google-calendar.Connect",
  z.object({ code: z.string(), redirectUri: z.url() }),
);

export const Disconnect = command("google-calendar.Disconnect", z.object({}));

export const ReadEvents = query(
  "google-calendar.ReadEvents",
  z.object({ from: Day, to: Day }),
  {
    result: z.object({ calendar: Calendar.nullable() }),
  },
);
