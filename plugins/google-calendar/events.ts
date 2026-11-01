import { z } from "zod";
import { event, secret } from "stelisjs/events";

export const SettingsChanged = event(
  "google-calendar.SettingsChanged",
  z.object({
    clientId: z
      .string()
      .trim()
      .min(1)
      .meta({
        title: "OAuth client id",
        description: [
          "1. In the [Google Cloud console](https://console.cloud.google.com/), enable the Google Calendar API for a project.",
          "2. Under Google Auth Platform, set up the consent screen as External and add each Google account that will connect a calendar as a test user.",
          "3. Create an OAuth client of type Web application and add the address of the page that connects the calendar, such as `http://localhost:1237/`, as an authorised redirect URI.",
          "4. Copy the client id here and the client secret below.",
        ].join("\n"),
      }),
    clientSecret: secret("google-calendar.clientSecret")
      .trim()
      .min(1)
      .meta({ title: "OAuth client secret" }),
  }),
);

export const Connected = event(
  "google-calendar.Connected",
  z.object({ refreshToken: secret("google-calendar.refreshToken") }),
);
export const Disconnected = event("google-calendar.Disconnected", z.object({}));
