import { z } from "zod";
import { event } from "stelisjs/events";

export const Connected = event(
  "google-calendar.Connected",
  z.object({ refreshToken: z.string() }),
);
export const Disconnected = event("google-calendar.Disconnected", z.object({}));
