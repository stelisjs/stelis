export class UnknownPlugin extends Error {
  readonly plugin: string;

  constructor(plugin: string) {
    super(`Unknown plugin "${plugin}".`);
    this.name = "UnknownPlugin";
    this.plugin = plugin;
  }
}

export type PluginSettingsRefusal =
  | "no_plugin_settings"
  | "invalid_plugin_settings";

export class PluginSettingsRefused extends Error {
  readonly code: PluginSettingsRefusal;
  readonly details?: unknown;

  constructor(code: PluginSettingsRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "PluginSettingsRefused";
    this.code = code;
    this.details = details;
  }
}

export class UnknownFieldOptions extends Error {
  constructor() {
    super("This field has no lookup provider.");
    this.name = "UnknownFieldOptions";
  }
}

/** Thrown by a plugin that needs a setting the user has not saved yet. */
export class PluginNotConfigured extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginNotConfigured";
  }
}
