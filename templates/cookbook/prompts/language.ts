import { readEvents } from "stelisjs";
import { LanguageChanged } from "../events/events.ts";
import { initial } from "../events/projection.ts";
import type { Language } from "../events/schema.ts";

export const programmerLanguageInstructions = "Always communicate in English, regardless of the cookbook language.";

export async function readLanguage(stelisUrl: string): Promise<Language> {
  const events = await readEvents(LanguageChanged, { url: stelisUrl });
  return events.at(-1)?.payload.language ?? initial.language;
}

export function languageInstructions(language: Language): string {
  return `Saved language code: ${language}.
Use the latest saved language for replies, summaries and questions.
For localized text, fill the selected language's key and fallback key ${initial.language},
and update existing translations when content changes.
Reuse ingredient IDs across languages; form new IDs as ${initial.language} slugs.`;
}
