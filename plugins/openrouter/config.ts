import { definePlugin } from "stelisjs";
import * as commands from "./commands.js";
import type { OpenRouterOptions } from "./options.js";
import { createGenerateImageHandler } from "./handlers/generateImage.js";

export * from "./commands.js";
export type { OpenRouterOptions } from "./options.js";

export function createOpenRouterPlugin(options: OpenRouterOptions = {}) {
  return definePlugin({
    name: "openrouter",
    description: "Generate images with the models on OpenRouter",
    icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#6467f2"/><path fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" d="M11 24h8c4 0 5-9 10-9h6M19 24c4 0 5 9 10 9h6"/><path fill="#fff" d="M33 10l6 5-6 5zM33 28l6 5-6 5z"/></svg>')}`,
    events: {},
    commands,
    handlers: [createGenerateImageHandler(options)],
  });
}

export default createOpenRouterPlugin();
