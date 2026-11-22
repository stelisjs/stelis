import { z } from "zod";

export const Day = z.iso.date();

export const CalendarEvent = z.object({
  id: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  url: z.string().optional(),
});
export type CalendarEvent = z.infer<typeof CalendarEvent>;

export const Calendar = z.object({
  name: z.string(),
  events: z.array(CalendarEvent),
});
export type Calendar = z.infer<typeof Calendar>;
