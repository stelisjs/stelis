import { projection } from "stelisjs/events";
import { Connected, Disconnected } from "./events.js";

export const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const CONSENT = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN = "https://oauth2.googleapis.com/token";
export const REVOKE = "https://oauth2.googleapis.com/revoke";
export const EVENTS =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export const refreshToken = projection([Connected, Disconnected], {
  initial: () => null as string | null,
  reduce: (_, event) =>
    Connected.is(event) ? event.payload.refreshToken : null,
});

export async function answer<Body>(
  response: Response,
  what: string,
): Promise<Body> {
  if (!response.ok) {
    throw new Error(
      `Google answered HTTP ${response.status} to ${what}: ${await response.text()}`,
    );
  }
  return (await response.json()) as Body;
}

export async function token<Body>(
  grant: Record<string, string>,
  signal: AbortSignal,
) {
  const response = await fetch(TOKEN, {
    method: "POST",
    signal,
    body: new URLSearchParams(grant),
  });
  return answer<Body>(response, "the token request");
}
