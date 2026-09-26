import { Button } from "./ui/button.js";
import { useEffect, useState } from "react";
import { requestJson, reason, StelisError } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import {
  ChatBotConfigField,
  configDefaults,
  configFieldKind,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import type { BotConfigSchema } from "./dynamic-chat-bots.js";

export const pluginSettingsLabels = {
  plugins: "Plugins",
  pluginSettings: "Plugin settings",
  noPlugins: "No plugins are installed.",
  noPluginSettings: "This plugin has no settings.",
  pluginNeedsSettings: "Needs configuration",
  pluginConfigured: "Configured",
  pluginSaved: "Settings saved.",
  pluginSave: "Save settings",
  pluginSaving: "Saving…",
  pluginSecretSaved: "A value is saved. Leave blank to keep it.",
  pluginBack: "Back",
};

export type PluginSettingsLabels = { [Key in keyof typeof pluginSettingsLabels]: string };
type Labels = PluginSettingsLabels & {
  loading: string;
  optionalBotSetting: string;
  botSettingJson: string;
  moreSettingOptions: string;
  invalidConfigJson: string;
  retryBotTemplates: string;
};

interface PluginView {
  name: string;
  description?: string;
  icon?: string;
  schema: BotConfigSchema | null;
  values: Record<string, unknown>;
  savedSecrets: string[];
  configured: boolean;
}

export function ChatPluginSettings({ labels }: { labels: Labels }) {
  const client = useStelisClient();
  const [plugins, setPlugins] = useState<PluginView[]>();
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setError("");
    setPlugins(undefined);
    requestJson<{ plugins: PluginView[] }>(client.url, "/api/plugins")
      .then(({ plugins }) => {
        if (current) setPlugins(plugins);
      })
      .catch((error) => {
        if (current) setError(reason(error));
      });
    return () => {
      current = false;
    };
  }, [client, revision]);
  const plugin = plugins?.find((entry) => entry.name === selected);
  return (
    <div className="stelis-chat-plugin-settings">
      {plugin && (
        <Button
          variant="ghost"
          type="button"
          className="stelis-chat-plugin-back"
          onClick={() => setSelected(undefined)}
        >
          {labels.pluginBack}
        </Button>
      )}
      <div
        className={`stelis-chat-plugin-heading${plugin ? "" : " stelis-chat-plugin-catalog-heading"}`}
      >
        <h2>{plugin ? `${labels.pluginSettings}: ${plugin.name}` : labels.plugins}</h2>
      </div>
      {error ? (
        <div role="alert">
          {error}{" "}
          <Button variant="ghost" type="button" onClick={() => setRevision((value) => value + 1)}>
            {labels.retryBotTemplates}
          </Button>
        </div>
      ) : !plugins ? (
        <p role="status">{labels.loading}</p>
      ) : plugin ? (
        <PluginForm
          key={plugin.name}
          plugin={plugin}
          labels={labels}
          onSaved={(updated) =>
            setPlugins((previous) =>
              previous?.map((item) => (item.name === updated.name ? updated : item)),
            )
          }
        />
      ) : plugins.length === 0 ? (
        <p>{labels.noPlugins}</p>
      ) : (
        <ul className="stelis-chat-plugin-grid" aria-label={labels.plugins}>
          {plugins.map((entry) => (
            <li key={entry.name}>
              <Button
                variant="ghost"
                type="button"
                className="stelis-chat-plugin-row stelis-chat-plugin-card"
                aria-label={entry.name}
                onClick={() => setSelected(entry.name)}
              >
                <PluginIcon name={entry.name} icon={entry.icon} />
                <span className="stelis-chat-plugin-copy">
                  <span className="stelis-chat-plugin-name">{entry.name}</span>
                  <span className="stelis-chat-plugin-description">
                    {entry.description ??
                      (!entry.schema
                        ? labels.noPluginSettings
                        : entry.configured
                          ? labels.pluginConfigured
                          : labels.pluginNeedsSettings)}
                  </span>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PluginIcon({ name, icon }: { name: string; icon?: string }) {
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
    </span>
  );
}

function formValues(plugin: PluginView) {
  const properties = plugin.schema?.properties ?? {};
  return {
    ...configDefaults(properties, plugin.schema?.required ?? []),
    ...Object.fromEntries(
      Object.entries(plugin.values).map(([name, value]) => [
        name,
        properties[name] && configFieldKind(properties[name]) === "json"
          ? JSON.stringify(value, null, 2)
          : value,
      ]),
    ),
  };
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
  if (!plugin.schema) return <p>{labels.noPluginSettings}</p>;
  const properties = plugin.schema.properties ?? {};
  const required = plugin.schema.required ?? [];
  return (
    <form
      aria-label={labels.pluginSettings}
      className="stelis-chat-plugin-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        const parsed = parseConfigFields(properties, required, values, labels.invalidConfigJson);
        setIssues(parsed.issues);
        setError("");
        setSaved(false);
        if (Object.keys(parsed.issues).length) return;
        for (const name of plugin.savedSecrets) {
          if (parsed.config[name] === "" || parsed.config[name] === undefined)
            delete parsed.config[name];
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
                error.details.map((issue: { path: string[]; message: string }) => [
                  issue.path[0],
                  issue.message,
                ]),
              ),
            );
          }
        } finally {
          setSaving(false);
        }
      }}
    >
      <fieldset disabled={saving}>
        {Object.entries(properties).map(([name, schema]) => (
          <ChatBotConfigField
            key={name}
            name={name}
            schema={
              plugin.savedSecrets.includes(name)
                ? {
                    ...schema,
                    description: [schema.description, labels.pluginSecretSaved]
                      .filter(Boolean)
                      .join("\n\n"),
                  }
                : schema
            }
            required={required.includes(name) && !plugin.savedSecrets.includes(name)}
            value={values[name]}
            error={issues[name]}
            optionalLabel={labels.optionalBotSetting}
            jsonLabel={labels.botSettingJson}
            moreLabel={labels.moreSettingOptions}
            onChange={(value) => {
              setValues((previous) => ({ ...previous, [name]: value }));
              setSaved(false);
            }}
          />
        ))}
        <Button type="submit">{saving ? labels.pluginSaving : labels.pluginSave}</Button>
      </fieldset>
      {error && (
        <p role="alert" className="stelis-chat-config-error">
          {error}
        </p>
      )}
      {saved && <p role="status">{labels.pluginSaved}</p>}
    </form>
  );
}
