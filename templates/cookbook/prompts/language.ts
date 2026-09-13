import { readEvents } from "stelisjs";
import { LanguageChanged } from "../events/events.ts";
import { initial } from "../events/projection.ts";
import type { Language } from "../events/schema.ts";

export async function readLanguage(stelisUrl: string): Promise<Language> {
  const events = await readEvents(LanguageChanged, { url: stelisUrl });
  return events.at(-1)?.payload.language ?? initial.language;
}

export function languageInstructions(language: Language): string {
  return `Saved language code: ${language}.
Use this language for replies, summaries and questions. If a later status or cookbook read
returns a different saved language, use that newer value.
For localized text, fill the selected language's key and the required fallback key ${initial.language}.
Follow the text schema, preserve existing translations, and refresh them when their content changes.
Reuse ingredient IDs across languages. For new IDs, use stable slugs in the fallback language.`;
}
