import { useEffect, useRef, useState, type ReactNode } from "react";
import { StelisError } from "../client/http.js";
import type { BotSettings } from "../core/bots/services/dynamic-bot-registry.js";
import {
  ListBots,
  UpdateBotSettings,
} from "../core/system/commands/stelis-commands.js";
import type { StelisClient } from "./client.js";
import { ask, sendForResult } from "./system-requests.js";
import { useAutosave } from "./chat-autosave.js";
import {
  ChatBotConfigField,
  configFormValues,
  detailIssues,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import type { ChatLabels } from "./chat.js";
import type { BotConfigSchema } from "./dynamic-chat-bots.js";
import { useStelisClient } from "./provider.js";

export type ChatBotSettingsView = Omit<BotSettings, "configurable"> & {
  configurable: BotConfigSchema;
};

export interface SavedSettings {
  config: Record<string, unknown>;
  version: number;
}

async function updateBotSettings(
  client: StelisClient,
  bot: string,
  saved: SavedSettings,
) {
  const updated = await sendForResult(client, {
    kind: "command",
    type: UpdateBotSettings.name,
    payload: { bot, ...saved },
  });
  return updated as ChatBotSettingsView;
}

export function useBotSettings(open: boolean) {
  const client = useStelisClient();
  const [settings, setSettings] = useState<Record<string, ChatBotSettingsView>>(
    {},
  );
  useEffect(() => {
    if (!open) {
      return;
    }
    let current = true;
    ask<{ bots: { id: string; settings?: ChatBotSettingsView }[] }>(
      client,
      ListBots.create({}),
    )
      .then(({ bots }) => {
        if (!current) {
          return;
        }
        setSettings(
          Object.fromEntries(
            bots.flatMap((bot) =>
              bot.settings ? [[bot.id, bot.settings] as const] : [],
            ),
          ),
        );
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [client, open]);
  return {
    settings,
    saved: (id: string, saved: ChatBotSettingsView) =>
      setSettings((previous) => ({ ...previous, [id]: saved })),
  };
}

export function ChatBotSettings({
  bot,
  title,
  identity,
  settings,
  labels,
  onSaved,
}: {
  bot: string;
  title: string;
  identity: ReactNode;
  settings: ChatBotSettingsView;
  labels: ChatLabels;
  onSaved(settings: ChatBotSettingsView): void;
}) {
  const client = useStelisClient();
  const properties = settings.configurable.properties ?? {};
  const required = settings.configurable.required ?? [];
  const [values, setValues] = useState(() =>
    configFormValues(properties, required, settings.config),
  );
  const parsedConfig = parseConfigFields(
    properties,
    required,
    values,
    labels.invalidConfigJson,
  );
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Record<string, string>>({});
  const version = useRef(settings.version);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const save = async (config: Record<string, unknown>) => {
    try {
      const saved = await updateBotSettings(client, bot, {
        config,
        version: version.current,
      });
      version.current = saved.version;
      onSaved(saved);
      if (mounted.current) {
        setError("");
        setIssues({});
      }
      return true;
    } catch (failure) {
      if (mounted.current) {
        setError(
          failure instanceof Error ? failure.message : labels.editBotFailed,
        );
        if (failure instanceof StelisError && Array.isArray(failure.details)) {
          setIssues(detailIssues(failure.details));
        }
      }
      return false;
    }
  };
  const invalid = Object.keys(parsedConfig.issues).length > 0;
  const flush = useAutosave(parsedConfig.config, (config) =>
    invalid ? Promise.resolve(false) : save(config),
  );
  const shownIssues = { ...issues, ...parsedConfig.issues };
  return (
    <form
      className="stelis-chat-create stelis-chat-bot-settings"
      aria-label={`${title} ${labels.editBot}`}
      onSubmit={(event) => {
        event.preventDefault();
        void flush();
      }}
    >
      <div className="stelis-chat-create-scroll">
        {identity}
        <div className="stelis-chat-create-fields">
          <section className="stelis-chat-create-section stelis-chat-create-compact">
            {Object.entries(properties).map(([key, schema]) => (
              <ChatBotConfigField
                key={key}
                name={key}
                schema={schema}
                required={required.includes(key)}
                value={values[key]}
                onChange={(value) =>
                  setValues((previous) => ({ ...previous, [key]: value }))
                }
                error={shownIssues[key]}
                optionalLabel={labels.optionalBotSetting}
                jsonLabel={labels.botSettingJson}
                moreLabel={labels.moreSettingOptions}
                optionsLabels={labels}
              />
            ))}
          </section>
          {error && (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}
