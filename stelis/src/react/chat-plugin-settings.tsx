import { Button } from "./ui/button.js";
import { useEffect, useState } from "react";
import { requestJson, StelisError } from "../client/http.js";
import { reason } from "../shared/reason.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";
import { ListPlugins } from "../core/system/commands/stelis-commands.js";
import {
  ChatBotConfigField,
  configFormValues,
  inlineMarkdown,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import type { BotConfigSchema } from "./dynamic-chat-bots.js";
import type { FieldOptionsLabels } from "./chat-field-options.js";

export const pluginSettingsLabels = {
  plugins: "Plugins",
  pluginSettings: "Plugin settings",
  noPlugins: "No plugins are installed.",
  noPluginSettings: "This plugin has no settings.",
  pluginNeedsSettings: "Needs configuration",
  pluginsNeedingSettings: "needing configuration",
  pluginSaved: "Settings saved.",
  pluginSave: "Save settings",
  pluginSaving: "Saving…",
};

export type PluginSettingsLabels = {
  [Key in keyof typeof pluginSettingsLabels]: string;
};
type Labels = PluginSettingsLabels &
  FieldOptionsLabels & {
    loading: string;
    optionalBotSetting: string;
    botSettingJson: string;
    moreSettingOptions: string;
    invalidConfigJson: string;
    retryBotTemplates: string;
  };

export interface PluginView {
  name: string;
  description?: string;
  icon?: string;
  setupGuide?: { title: string; steps: string[] };
  tools: string[];
  schema: BotConfigSchema | null;
  values: Record<string, unknown>;
  configured: boolean;
}

export const pluginNeedsSettings = (plugin: PluginView) =>
  plugin.schema !== null && !plugin.configured;

export interface PluginList {
  plugins?: PluginView[];
  error: string;
  retry(): void;
  saved(plugin: PluginView): void;
}

export function usePluginList(open: boolean): PluginList {
  const client = useStelisClient();
  const [plugins, setPlugins] = useState<PluginView[]>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [request, setRequest] = useState({ client, open, revision });
  if (
    request.client !== client ||
    request.open !== open ||
    request.revision !== revision
  ) {
    setRequest({ client, open, revision });
    if (open) {
      setError("");
    }
  }
  useEffect(() => {
    if (!open) {
      return;
    }
    let current = true;
    ask<{ plugins: PluginView[] }>(client, ListPlugins.create({}))
      .then(({ plugins }) => {
        if (current) {
          setPlugins(plugins);
        }
      })
      .catch((error) => {
        if (current) {
          setError(reason(error));
        }
      });
    return () => {
      current = false;
    };
  }, [client, open, revision]);
  return {
    plugins,
    error,
    retry: () => setRevision((value) => value + 1),
    saved: (updated) =>
      setPlugins((previous) =>
        previous?.map((item) => (item.name === updated.name ? updated : item)),
      ),
  };
}

export function ChatPluginSettings({
  list,
  labels,
  selected,
  onSelect,
}: {
  list: PluginList;
  labels: Labels;
  selected?: string;
  onSelect(plugin: string | undefined): void;
}) {
  const { plugins, error } = list;
  const plugin = plugins?.find((entry) => entry.name === selected);
  return (
    <div className="stelis-chat-plugin-settings">
      {plugin ? (
        <PluginForm
          key={plugin.name}
          plugin={plugin}
          labels={labels}
          onSaved={list.saved}
        />
      ) : (
        <div className="stelis-chat-plugin-scroll">
          {error ? (
            <div role="alert">
              {error}{" "}
              <Button variant="ghost" type="button" onClick={list.retry}>
                {labels.retryBotTemplates}
              </Button>
            </div>
          ) : !plugins ? (
            <p role="status">{labels.loading}</p>
          ) : plugins.length === 0 ? (
            <p>{labels.noPlugins}</p>
          ) : (
            <ul className="stelis-chat-plugin-grid" aria-label={labels.plugins}>
              {plugins.map((entry) => {
                const attention = pluginNeedsSettings(entry);
                return (
                  <li key={entry.name}>
                    <Button
                      variant="ghost"
                      type="button"
                      className="stelis-chat-plugin-row stelis-chat-plugin-card"
                      aria-label={
                        attention
                          ? `${entry.name}, ${labels.pluginNeedsSettings}`
                          : entry.name
                      }
                      onClick={() => onSelect(entry.name)}
                    >
                      <PluginIcon
                        name={entry.name}
                        icon={entry.icon}
                        attention={attention}
                      />
                      <span className="stelis-chat-plugin-copy">
                        <span className="stelis-chat-plugin-name">
                          {entry.name}
                        </span>
                        {(entry.description || !entry.schema) && (
                          <span className="stelis-chat-plugin-description">
                            {entry.description ?? labels.noPluginSettings}
                          </span>
                        )}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function PluginIcon({
  name,
  icon,
  attention,
}: {
  name: string;
  icon?: string;
  attention: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className="stelis-chat-plugin-icon" aria-hidden="true">
      {icon && icon !== failed ? (
        <img
          src={icon}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(icon)}
        />
      ) : (
        name.charAt(0).toUpperCase()
      )}
      {attention ? <span className="stelis-chat-attention" /> : null}
    </span>
  );
}

function PluginSetupGuide({ guide }: { guide: PluginView["setupGuide"] }) {
  if (!guide) {
    return null;
  }
  return (
    <details className="stelis-chat-plugin-guide">
      <summary>{guide.title}</summary>
      <ol>
        {guide.steps.map((step) => (
          <li key={step}>{inlineMarkdown(step)}</li>
        ))}
      </ol>
    </details>
  );
}

function formValues(plugin: PluginView) {
  return configFormValues(
    plugin.schema?.properties ?? {},
    plugin.schema?.required ?? [],
    plugin.values,
  );
}

function PluginForm({
  plugin,
  labels,
  onSaved,
}: {
  plugin: PluginView;
  labels: Labels;
  onSaved(plugin: PluginView): void;
}) {
  const client = useStelisClient();
  const [values, setValues] = useState(() => formValues(plugin));
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!plugin.schema) {
    return (
      <div className="stelis-chat-plugin-scroll">
        <PluginSetupGuide guide={plugin.setupGuide} />
        <p>{labels.noPluginSettings}</p>
      </div>
    );
  }
  const properties = plugin.schema.properties ?? {};
  const required = plugin.schema.required ?? [];
  return (
    <form
      aria-label={labels.pluginSettings}
      className="stelis-chat-plugin-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) {
          return;
        }
        const parsed = parseConfigFields(
          properties,
          required,
          values,
          labels.invalidConfigJson,
        );
        setIssues(parsed.issues);
        setError("");
        setSaved(false);
        if (Object.keys(parsed.issues).length) {
          return;
        }
        for (const [name, value] of Object.entries(parsed.config)) {
          if (value === "" && !required.includes(name)) {
            delete parsed.config[name];
          }
        }
        setSaving(true);
        try {
          const updated = await requestJson<PluginView>(
            client.url,
            `/api/plugins/${encodeURIComponent(plugin.name)}/settings`,
            {
              method: "POST",
              body: JSON.stringify({ values: parsed.config }),
            },
          );
          onSaved(updated);
          setValues(formValues(updated));
          setSaved(true);
        } catch (error) {
          setError(reason(error));
          if (error instanceof StelisError && Array.isArray(error.details)) {
            setIssues(
              Object.fromEntries(
                error.details.map(
                  (issue: { path: string[]; message: string }) => [
                    issue.path[0],
                    issue.message,
                  ],
                ),
              ),
            );
          }
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="stelis-chat-plugin-scroll">
        <PluginSetupGuide guide={plugin.setupGuide} />
        <fieldset disabled={saving}>
          {Object.entries(properties).map(([name, schema]) => (
            <ChatBotConfigField
              key={name}
              name={name}
              schema={schema}
              required={required.includes(name)}
              value={values[name]}
              error={issues[name]}
              optionalLabel={labels.optionalBotSetting}
              jsonLabel={labels.botSettingJson}
              moreLabel={labels.moreSettingOptions}
              optionsLabels={labels}
              onChange={(value) => {
                setValues((previous) => ({ ...previous, [name]: value }));
                setSaved(false);
              }}
            />
          ))}
        </fieldset>
      </div>
      <footer className="stelis-chat-create-actions">
        {error && (
          <p role="alert" className="stelis-chat-config-error">
            {error}
          </p>
        )}
        {saved && <p role="status">{labels.pluginSaved}</p>}
        <Button type="submit" disabled={saving}>
          {saving ? labels.pluginSaving : labels.pluginSave}
        </Button>
      </footer>
    </form>
  );
}
