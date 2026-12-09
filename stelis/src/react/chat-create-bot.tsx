import { Button } from "./ui/button.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Label } from "./ui/label.js";
import { Checkbox } from "./ui/checkbox.js";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { StelisError } from "../client/http.js";
import {
  CreateDynamicBot,
  UpdateDynamicBot,
} from "../core/system/commands/stelis-commands.js";
import type { StelisClient } from "./client.js";
import { sendForResult } from "./system-requests.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { ChatBotTemplate } from "./dynamic-chat-bots.js";
import {
  ChatBotConfigField,
  configDefaults,
  configFormValues,
  detailIssues,
  parseConfigFields,
  unsetConfigFields,
} from "./chat-bot-config-field.js";
import { ChatBotSelect } from "./chat-bot-select.js";
import {
  ChatBotCommandPreview,
  useBotCommandPreview,
} from "./chat-bot-command-preview.js";
import type { DynamicBotInstance } from "../core/bots/services/dynamic-bot-registry.js";
import {
  defaultBotAvatar,
  randomBotAvatar,
} from "../core/bots/definitions/bot-avatars.js";
import { ChatBotAvatarPicker } from "./chat-bot-avatar-picker.js";
import { PluginIcon, usePluginList } from "./chat-plugin-settings.js";

type Tab = "profile" | "commands";

const NAMES = new Intl.ListFormat("en", { type: "conjunction" });

export function ChatCreateBot({
  templates,
  labels,
  onCancel,
  onClose,
  onSaved,
  instance,
}: {
  templates: readonly ChatBotTemplate[];
  labels: ChatLabels;
  onCancel(): void;
  onClose(): void;
  onSaved(instance: DynamicBotInstance): void;
  instance?: DynamicBotInstance;
}) {
  const client = useStelisClient();
  const id = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(instance?.name ?? "");
  const [avatar, setAvatar] = useState(() =>
    instance
      ? (instance.avatar ?? defaultBotAvatar(instance.id))
      : randomBotAvatar(),
  );
  const [templateName, setTemplateName] = useState(
    instance?.template ?? templates[0]?.name ?? "",
  );
  const template = templates.find((entry) => entry.name === templateName);
  const properties = template?.configurable.properties ?? {};
  const required = template?.configurable.required ?? [];
  const [values, setValues] = useState(() =>
    configFormValues(properties, required, instance?.config ?? {}),
  );
  const [prompt, setPrompt] = useState(
    instance?.prompt ?? template?.prompt ?? "",
  );
  const [tab, setTab] = useState<Tab>("profile");
  const listed = usePluginList(true).plugins;
  const choices = listed?.filter((plugin) => plugin.tools.length > 0) ?? [];
  const [ticked, setTicked] = useState<readonly string[]>(
    instance?.plugins ?? [],
  );
  const plugins = listed
    ? ticked.filter((name) => choices.some((plugin) => plugin.name === name))
    : ticked;
  const parsedConfig = parseConfigFields(
    properties,
    required,
    values,
    labels.invalidConfigJson,
  );
  const settings = {
    name: name.trim() || "preview",
    avatar,
    template: templateName,
    config: parsedConfig.config,
    prompt,
    plugins,
  };
  const unset = unsetConfigFields(properties, required, parsedConfig.config);
  const preview = useBotCommandPreview(
    Object.keys(parsedConfig.issues).length || !template || unset.length > 0
      ? null
      : settings,
    labels,
    unset.length > 0 && Object.keys(parsedConfig.issues).length === 0
      ? labels.previewNeeds.replace("{settings}", () => NAMES.format(unset))
      : undefined,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Record<string, string>>({});
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    nameInput.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);
  const choose = (next: ChatBotTemplate) => {
    setTemplateName(next.name);
    setPrompt(next.prompt ?? "");
    setValues(
      configDefaults(
        next.configurable.properties ?? {},
        next.configurable.required ?? [],
      ),
    );
    setError("");
    setIssues({});
  };
  const submit = async () => {
    if (submitting.current || !template) {
      return;
    }
    setError("");
    setIssues({});
    const invalid = { ...parsedConfig.issues };
    for (const key of required) {
      const value = parsedConfig.config[key];
      if (key in properties && (value === undefined || value === "")) {
        invalid[key] ??= labels.botSettingRequired;
      }
    }
    if (!name.trim()) {
      setError(labels.botNameRequired);
      flushSync(() => setTab("profile"));
      nameInput.current?.focus();
      return;
    }
    if (Object.keys(invalid).length) {
      setIssues(invalid);
      setError(labels.checkBotSettings);
      setTab("profile");
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      onSaved(await saveBot(client, settings, instance));
    } catch (failure) {
      if (mounted.current) {
        rejected(failure);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) {
        setSaving(false);
      }
    }
  };
  const rejected = (failure: unknown) => {
    const fallback = instance ? labels.editBotFailed : labels.createBotFailed;
    setError(failure instanceof Error ? failure.message : fallback);
    if (!(failure instanceof StelisError) || !Array.isArray(failure.details)) {
      return;
    }
    const invalid = detailIssues(failure.details);
    setIssues(invalid);
    if (Object.keys(invalid).length > 0) {
      setTab("profile");
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <ChatBackButton
          label={labels.back}
          disabled={saving}
          onClick={onCancel}
        />
        <div className="stelis-chat-title">
          <strong>{instance ? labels.editBot : labels.newBot}</strong>
          <small>{instance ? labels.editBotHelp : labels.createBotHelp}</small>
        </div>
        <ChatCloseButton label={labels.close} onClick={onClose} />
      </header>
      <div className="stelis-chat-create-layout">
        <nav
          className="stelis-chat-create-nav"
          aria-label={instance ? labels.editBot : labels.newBot}
        >
          {(
            [
              ["profile", labels.botProfile],
              ["commands", labels.cliCommands],
            ] as const
          ).map(([value, label]) => (
            <Button
              variant="ghost"
              key={value}
              type="button"
              aria-current={tab === value ? "true" : undefined}
              aria-controls={`${id}-${value}`}
              onClick={() => setTab(value)}
            >
              {label}
            </Button>
          ))}
        </nav>
        <form
          id={`${id}-form`}
          className="stelis-chat-create"
          aria-label={instance ? labels.editBot : labels.newBot}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="stelis-chat-create-scroll">
            <fieldset disabled={saving} className="stelis-chat-create-fields">
              <section
                id={`${id}-profile`}
                className="stelis-chat-create-section"
                aria-label={labels.botProfile}
                hidden={tab !== "profile"}
              >
                <div className="stelis-chat-config-field">
                  <Label htmlFor={id}>{labels.botName}</Label>
                  <div className="stelis-chat-bot-identity">
                    <ChatBotAvatarPicker
                      value={avatar}
                      onChange={setAvatar}
                      label={labels.botAvatar}
                      disabled={saving}
                    />
                    <Input
                      ref={nameInput}
                      id={id}
                      autoComplete="off"
                      value={name}
                      required
                      onChange={(event) => setName(event.target.value)}
                    />
                  </div>
                </div>
                <div className="stelis-chat-config-field">
                  <Label htmlFor={`${id}-template`}>{labels.botTemplate}</Label>
                  <ChatBotSelect
                    id={`${id}-template`}
                    choices={templates.map((entry) => entry.name)}
                    value={templateName}
                    onChange={(name) =>
                      choose(templates.find((entry) => entry.name === name)!)
                    }
                    required
                  />
                </div>
                {Object.entries(properties).map(([key, schema]) => (
                  <ChatBotConfigField
                    key={`${templateName}:${key}`}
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
                {choices.length > 0 && (
                  <div
                    className="stelis-chat-config-field"
                    role="group"
                    aria-labelledby={`${id}-plugins`}
                  >
                    <Label id={`${id}-plugins`}>{labels.botPlugins}</Label>
                    <ul className="stelis-chat-bot-plugins">
                      {choices.map((plugin) => (
                        <li key={plugin.name}>
                          <Label>
                            <Checkbox
                              checked={ticked.includes(plugin.name)}
                              onCheckedChange={(checked) =>
                                setTicked((previous) =>
                                  checked
                                    ? [...previous, plugin.name]
                                    : previous.filter(
                                        (name) => name !== plugin.name,
                                      ),
                                )
                              }
                            />
                            <PluginIcon
                              name={plugin.name}
                              icon={plugin.icon}
                              attention={false}
                            />
                            <span>
                              <strong>{plugin.name}</strong>
                              {plugin.description && (
                                <small>{plugin.description}</small>
                              )}
                            </span>
                          </Label>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="stelis-chat-config-field">
                  <Label htmlFor={`${id}-new-prompt`}>{labels.botPrompt}</Label>
                  <Textarea
                    id={`${id}-new-prompt`}
                    rows={14}
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                  />
                </div>
              </section>
              <div
                id={`${id}-commands`}
                className="stelis-chat-create-panel"
                role="group"
                aria-label={labels.cliCommands}
                hidden={tab !== "commands"}
              >
                <ChatBotCommandPreview preview={preview} labels={labels} />
              </div>
            </fieldset>
          </div>
        </form>
        <footer className="stelis-chat-create-actions">
          {error && (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          )}
          <Button
            variant="ghost"
            type="button"
            disabled={saving}
            onClick={onCancel}
          >
            {labels.cancelCreateBot}
          </Button>
          <Button
            type="submit"
            form={`${id}-form`}
            disabled={saving || !template || !name.trim()}
          >
            {saving
              ? instance
                ? labels.savingBot
                : labels.creatingBot
              : instance
                ? labels.saveBot
                : labels.createBot}
          </Button>
        </footer>
      </div>
    </>
  );
}

async function saveBot(
  client: StelisClient,
  settings: Record<string, unknown>,
  instance?: DynamicBotInstance,
) {
  const saved = await sendForResult(client, {
    kind: "command",
    type: instance ? UpdateDynamicBot.name : CreateDynamicBot.name,
    payload: instance
      ? { ...settings, id: instance.id, version: instance.version }
      : settings,
  });
  return saved as DynamicBotInstance;
}
