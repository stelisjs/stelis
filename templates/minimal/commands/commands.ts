import { command } from "stelisjs/events";
import { z } from "zod";

export const SummarizeNotes = command("SummarizeNotes", z.object({}));
