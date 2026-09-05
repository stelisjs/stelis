import { command } from "stelisjs/events";
import { z } from "zod";

export const RequestTick = command("RequestTick", z.object({}));

export const SummarizeNotes = command("SummarizeNotes", z.object({}));
