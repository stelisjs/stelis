import { PluginNotConfigured } from "stelisjs";

export interface OpenRouterOptions {
  apiKey?: string;
}

export function requireApiKey(options: OpenRouterOptions): string {
  const key = options.apiKey ?? process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new PluginNotConfigured(
      "Set OPENROUTER_API_KEY before generating an image.",
    );
  }
  return key;
}
