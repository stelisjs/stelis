import { z } from "zod";
import type { Envelope } from "../events/event.js";
import type { EventLog } from "../events/event-log.js";
import { ConcurrencyError } from "../events/ports.js";
import { SessionTypeSettingsUpdated } from "../system/stelis-events.js";
import { reason } from "../../shared/reason.js";
import { SessionTypeSettings, type SessionTypeDef } from "./session-type.js";

export type SessionTypeRefusal =
  | "unknown_session_type"
  | "invalid_session_type_settings"
  | "session_type_update_conflict";

export class SessionTypeError extends Error {
  readonly code: SessionTypeRefusal;
  readonly details?: unknown;
  constructor(code: SessionTypeRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "SessionTypeError";
    this.code = code;
    this.details = details;
  }
}

export interface SessionTypeSettingsView {
  configurable: Record<string, unknown>;
  config: SessionTypeSettings;
  version: number;
}

export interface SessionTypeView {
  id: string;
  name: string;
  settings: SessionTypeSettingsView;
}

const updateInput = z.strictObject({
  config: z.record(z.string(), z.json()),
  version: z.number().int().nonnegative(),
});

const CONFIGURABLE: Record<string, unknown> = z.toJSONSchema(SessionTypeSettings, {
  io: "input",
});

export class SessionTypeRegistry {
  readonly #types: ReadonlyMap<string, SessionTypeDef>;
  readonly #saved = new Map<
    string,
    { config?: SessionTypeSettings; position: number; version: number }
  >();
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  #unsubscribe?: () => void;

  constructor(options: {
    log: EventLog;
    types: readonly SessionTypeDef[];
    warn?: (message: string) => void;
  }) {
    this.#log = options.log;
    this.#warn = options.warn ?? (() => {});
    this.#types = new Map(options.types.map((type) => [type.id, type]));
  }

  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("SessionTypeRegistry is already started.");
    }
    let replaying = true;
    const pending: Envelope[] = [];
    this.#unsubscribe = this.#log.subscribe((event) => {
      if (!SessionTypeSettingsUpdated.is(event)) {
        return;
      }
      if (replaying) {
        pending.push(event);
      } else {
        this.#apply(event);
      }
    });
    try {
      for await (const event of this.#log.read({ types: [SessionTypeSettingsUpdated.name] })) {
        this.#apply(event);
      }
      for (const event of pending) {
        this.#apply(event);
      }
      replaying = false;
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  list(): SessionTypeView[] {
    return [...this.#types.values()].map(({ id, name }) => ({
      id,
      name,
      settings: this.settings(id),
    }));
  }

  settings(id: string): SessionTypeSettingsView {
    const type = this.#known(id);
    const saved = this.#saved.get(id);
    return {
      configurable: CONFIGURABLE,
      config: saved?.config ?? type.defaults,
      version: saved?.version ?? 0,
    };
  }

  async updateSettings(id: string, input: unknown): Promise<SessionTypeSettingsView> {
    this.#known(id);
    const parsed = updateInput.safeParse(input);
    if (!parsed.success) {
      throw new SessionTypeError(
        "invalid_session_type_settings",
        "Session type settings require the saved version and valid values.",
        parsed.error.issues,
      );
    }
    const { version, config } = parsed.data;
    const checked = SessionTypeSettings.safeParse(config);
    if (!checked.success) {
      throw new SessionTypeError(
        "invalid_session_type_settings",
        `Invalid settings for session type "${id}".`,
        checked.error.issues.map((issue) => ({ ...issue, path: ["config", ...issue.path] })),
      );
    }
    try {
      const [event] = await this.#log.append(
        SessionTypeSettingsUpdated.create({ id, config: checked.data }),
        { origin: "api", streamId: `session-type-settings:${id}`, expectedVersion: version },
      );
      this.#apply(event!);
      return this.settings(id);
    } catch (error) {
      if (error instanceof ConcurrencyError) {
        throw new SessionTypeError(
          "session_type_update_conflict",
          "Session type settings changed. Reopen the settings and try again.",
        );
      }
      throw error;
    }
  }

  #known(id: string): SessionTypeDef {
    const type = this.#types.get(id);
    if (!type) {
      throw new SessionTypeError("unknown_session_type", `There is no session type "${id}".`);
    }
    return type;
  }

  #apply(event: Envelope): void {
    if (!SessionTypeSettingsUpdated.is(event)) {
      return;
    }
    const { id, config } = event.payload;
    const previous = this.#saved.get(id);
    if ((previous?.position ?? -1) >= event.position) {
      return;
    }
    const version = event.version ?? (previous?.version ?? 0) + 1;
    if (!this.#types.has(id)) {
      this.#saved.set(id, { position: event.position, version });
      return this.#warn(`Saved settings name session type "${id}", which is not configured.`);
    }
    const parsed = SessionTypeSettings.safeParse(config);
    if (!parsed.success) {
      this.#warn(
        `Session type "${id}" saved settings are invalid, so it runs with its defaults: ${reason(parsed.error)}`,
      );
    }
    this.#saved.set(id, {
      config: parsed.success ? parsed.data : undefined,
      position: event.position,
      version,
    });
  }
}
