import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { StelisError } from "../client/http.js";
import type { BotSettings } from "../core/bots/services/dynamic-bot-registry.js";
import {
  ListBots,
  UpdateBotSettings,
} from "../core/system/commands/stelis-commands.js";
import type { StelisClient } from "./client.js";
import { ask, sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import {
  ChatBotConfigField,
  configFormValues,
  detailIssues,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import type { ChatBot, ChatLabels } from "./chat.js";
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
  bot: { bot, title = bot },
  avatar,
  settings,
  labels,
  save,
  help = labels.botSettingsHelp,
  onCancel,
  onClose,
  onSaved,
}: {
  bot: Pick<ChatBot, "bot" | "title">;
  avatar?: ReactNode;
  settings: ChatBotSettingsView;
  labels: ChatLabels;
  save?(saved: SavedSettings): Promise<ChatBotSettingsView>;
  help?: string;
  onCancel?(): void;
  onClose(): void;
  onSaved(settings: ChatBotSettingsView): void;
}) {
  const client = useStelisClient();
  const id = useId();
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Record<string, string>>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const submit = async () => {
    if (saving) {
      return;
    }
    setError("");
    const invalid = { ...parsedConfig.issues };
    setIssues(invalid);
    if (Object.keys(invalid).length) {
      setError(labels.checkBotSettings);
      return;
    }
    setSaving(true);
    try {
      const saved = { config: parsedConfig.config, version: settings.version };
      onSaved(
        await (save ? save(saved) : updateBotSettings(client, bot, saved)),
      );
    } catch (failure) {
      if (!mounted.current) {
        return;
      }
      setError(
        failure instanceof Error ? failure.message : labels.editBotFailed,
      );
      if (failure instanceof StelisError && Array.isArray(failure.details)) {
        setIssues(detailIssues(failure.details));
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
      }
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        {onCancel ? (
          <ChatBackButton
            label={labels.back}
            disabled={saving}
            onClick={onCancel}
          />
        ) : null}
        {avatar}
        <div className="stelis-chat-title">
          <strong>
            {title} · {labels.editBot}
          </strong>
          <small>{help}</small>
        </div>
        <ChatCloseButton label={labels.close} onClick={onClose} />
      </header>
      <div className="stelis-chat-create-layout stelis-chat-bot-settings">
        <form
          id={`${id}-form`}
          className="stelis-chat-create"
          aria-label={`${title} ${labels.editBot}`}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="stelis-chat-create-scroll">
            <fieldset disabled={saving} className="stelis-chat-create-fields">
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
                    error={issues[key]}
                    optionalLabel={labels.optionalBotSetting}
                    jsonLabel={labels.botSettingJson}
                    moreLabel={labels.moreSettingOptions}
                  />
                ))}
              </section>
            </fieldset>
          </div>
        </form>
        <footer className="stelis-chat-create-actions">
          {error && (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          )}
          {onCancel ? (
            <Button
              variant="ghost"
              type="button"
              disabled={saving}
              onClick={onCancel}
            >
              {labels.cancelCreateBot}
            </Button>
          ) : null}
          <Button type="submit" form={`${id}-form`} disabled={saving}>
            {saving ? labels.savingBot : labels.saveBot}
          </Button>
        </footer>
      </div>
    </>
  );
}
