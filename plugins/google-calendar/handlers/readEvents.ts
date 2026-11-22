import { defineHandler } from "stelisjs";
import { ReadEvents } from "../commands.js";
import { answer, EVENTS, refreshToken, token } from "../google.js";
import { oauthClient, type GoogleCalendarOptions } from "../options.js";
import { open, tokenKey } from "../token.js";
import type { CalendarEvent } from "../schemas.js";

type When = { date: string } | { dateTime: string };

interface EventList {
  summary: string;
  items: {
    id: string;
    summary?: string;
    start: When;
    end: When;
    htmlLink?: string;
  }[];
  nextPageToken?: string;
}

const eventOf = ({
  id,
  summary,
  start,
  end,
  htmlLink,
}: EventList["items"][number]) => ({
  id,
  title: summary ?? "",
  start: "date" in start ? start.date : start.dateTime,
  end: "date" in end ? end.date : end.dateTime,
  allDay: "date" in start,
  ...(htmlLink && { url: htmlLink }),
});

export function createReadEventsHandler(options: GoogleCalendarOptions) {
  return defineHandler({
    trigger: ReadEvents,
    async handler({ payload }, { getState, signal }) {
      const client = oauthClient(options);
      const refresh = open(tokenKey(options), await getState(refreshToken));
      if (!client || !refresh) {
        return { calendar: null };
      }
      const { access_token } = await token<{ access_token: string }>(
        { ...client, grant_type: "refresh_token", refresh_token: refresh },
        signal,
      );
      const events: CalendarEvent[] = [];
      let name = "Google";
      let pageToken: string | undefined;
      do {
        const query = new URLSearchParams({
          singleEvents: "true",
          orderBy: "startTime",
          timeMin: `${payload.from}T00:00:00Z`,
          timeMax: `${payload.to}T00:00:00Z`,
          maxResults: "2500",
          ...(pageToken && { pageToken }),
        });
        const response = await fetch(`${EVENTS}?${query.toString()}`, {
          signal,
          headers: { authorization: `Bearer ${access_token}` },
        });
        const page = await answer<EventList>(response, "the events request");
        name = page.summary;
        events.push(...page.items.map(eventOf));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return { calendar: { name, events } };
    },
  });
}
