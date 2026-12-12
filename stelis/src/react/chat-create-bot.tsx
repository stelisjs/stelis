import { Button } from "./ui/button.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Label } from "./ui/label.js";
import { Checkbox } from "./ui/checkbox.js";
import { useEffect, useId, useRef, useState } from "react";
import { StelisError } from "../client/http.js";
import {
  CreateBot,
  UpdateBot,
} from "../core/system/commands/stelis-commands.js";
import type { StelisClient } from "./client.js";
import { sendForResult } from "./system-requests.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { ChatBotTemplate } from "./chat-bots.js";
import {
  ChatBotConfigFields,
  configDefaults,
  configFormValues,
  detailIssues,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import { ChatBotSelect } from "./chat-bot-select.js";
import type { BotInstance } from "../core/bots/services/bot-registry.js";
import {
  defaultBotAvatar,
  randomBotAvatar,
} from "../core/bots/definitions/bot-avatars.js";
import { ChatBotAvatarPicker } from "./chat-bot-avatar-picker.js";
import { useAutosave } from "./chat-autosave.js";
import { PluginIcon, usePluginList } from "./chat-plugin-settings.js";
import { ChatBotTriggers } from "./chat-bot-triggers.js";
import { ChatDisclosure } from "./chat-disclosure.js";
import { enabledSummary } from "./chat-field-options.js";
import { ChatBotFolderField } from "./chat-bot-folder.js";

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
  onCancel?(): void;
  onClose?(): void;
  onSaved(instance: BotInstance): void;
  instance?: BotInstance;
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
  const [folder, setFolder] = useState(instance?.folder ?? "");
  const chosenFolder =
    template?.folder === undefined ? (instance?.folder ?? "") : folder.trim();
  const listed = usePluginList(true).plugins;
  const choices = listed?.filter((plugin) => plugin.tools.length > 0) ?? [];
  const [picked, setPicked] = useState<readonly string[] | undefined>(
    instance ? (instance.plugins ?? []) : undefined,
  );
  const ticked = picked ?? choices.map((plugin) => plugin.name);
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
    ...(chosenFolder === "" ? {} : { folder: chosenFolder }),
  };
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
  const rejected = (failure: unknown) => {
    const fallback = instance ? labels.editBotFailed : labels.createBotFailed;
    setError(failure instanceof Error ? failure.message : fallback);
    if (!(failure instanceof StelisError) || !Array.isArray(failure.details)) {
      return;
    }
    setIssues(detailIssues(failure.details));
  };
  const check = (focusName: boolean) => {
    setError("");
    setIssues({});
    const invalid = { ...parsedConfig.issues };
    for (const key of required) {
      const value = parsedConfig.config[key];
      if (key in properties && (value === undefined || value === "")) {
        invalid[key] ??= labels.botSettingRequired;
      }
    }
    if (template?.folder === "required" && chosenFolder === "") {
      invalid["folder"] = labels.botSettingRequired;
    }
    if (!name.trim()) {
      setError(labels.botNameRequired);
      if (focusName) {
        nameInput.current?.focus();
      }
      return false;
    }
    if (Object.keys(invalid).length) {
      setIssues(invalid);
      setError(labels.checkBotSettings);
      return false;
    }
    return true;
  };
  const version = useRef(instance?.version ?? 0);
  const flush = useAutosave({ ...settings, plugins: ticked }, async () => {
    if (!instance || !template || !check(false)) {
      return false;
    }
    try {
      const saved = await saveBot(client, settings, {
        id: instance.id,
        version: version.current,
      });
      version.current = saved.version;
      onSaved(saved);
      return true;
    } catch (failure) {
      if (mounted.current) {
        rejected(failure);
      }
      return false;
    }
  });
  const submit = async () => {
    if (submitting.current || !template || !check(true)) {
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      onSaved(await saveBot(client, settings));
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
  return (
    <>
      {instance ? null : (
        <header className="stelis-chat-header stelis-chat-toolbar">
          {onCancel && (
            <ChatBackButton
              label={labels.back}
              disabled={saving}
              onClick={onCancel}
            />
          )}
          <div className="stelis-chat-title">
            <strong>{labels.newBot}</strong>
            <small>{labels.createBotHelp}</small>
          </div>
          {onClose && (
            <ChatCloseButton label={labels.close} onClick={onClose} />
          )}
        </header>
      )}
      <div className="stelis-chat-create-layout">
        <form
          id={`${id}-form`}
          className="stelis-chat-create"
          aria-label={instance ? labels.editBot : labels.newBot}
          onSubmit={(event) => {
            event.preventDefault();
            void (instance ? flush() : submit());
          }}
        >
          <div className="stelis-chat-create-scroll">
            <fieldset disabled={saving} className="stelis-chat-create-fields">
              <section className="stelis-chat-create-section">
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
                {template?.folder === undefined ? null : (
                  <ChatBotFolderField
                    value={folder}
                    required={template.folder === "required"}
                    optionalLabel={labels.optionalBotSetting}
                    error={issues["folder"]}
                    disabled={saving}
                    labels={labels}
                    onChange={setFolder}
                  />
                )}
                <ChatBotConfigFields
                  key={templateName}
                  properties={properties}
                  required={required}
                  values={values}
                  issues={issues}
                  labels={labels}
                  onChange={(key, value) =>
                    setValues((previous) => ({ ...previous, [key]: value }))
                  }
                />
                {choices.length > 0 && (
                  <ChatDisclosure
                    label={labels.botPlugins}
                    summary={enabledSummary(plugins.length, labels)}
                  >
                    <ul
                      className="stelis-chat-bot-plugins"
                      role="group"
                      aria-label={labels.botPlugins}
                    >
                      {choices.map((plugin) => (
                        <li key={plugin.name}>
                          <Label>
                            <Checkbox
                              checked={ticked.includes(plugin.name)}
                              onCheckedChange={(checked) =>
                                setPicked(
                                  checked
                                    ? [...ticked, plugin.name]
                                    : ticked.filter(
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
                  </ChatDisclosure>
                )}
                {instance && (
                  <ChatDisclosure label={labels.botPrompt}>
                    <Textarea
                      rows={14}
                      value={prompt}
                      aria-label={labels.botPrompt}
                      aria-describedby={`${id}-prompt-help`}
                      onChange={(event) => setPrompt(event.target.value)}
                    />
                    <p
                      id={`${id}-prompt-help`}
                      className="stelis-chat-config-help"
                    >
                      {labels.botPromptHelp}
                    </p>
                  </ChatDisclosure>
                )}
                {instance && (
                  <ChatBotTriggers
                    bot={instance.id}
                    plugins={instance.plugins ?? []}
                    listed={listed}
                    labels={labels}
                  />
                )}
              </section>
              {instance && error ? (
                <p className="stelis-chat-config-error" role="alert">
                  {error}
                </p>
              ) : null}
            </fieldset>
          </div>
        </form>
        {instance ? null : (
          <footer className="stelis-chat-create-actions">
            {error && (
              <p className="stelis-chat-config-error" role="alert">
                {error}
              </p>
            )}
            {onCancel && (
              <Button
                variant="ghost"
                type="button"
                disabled={saving}
                onClick={onCancel}
              >
                {labels.cancelCreateBot}
              </Button>
            )}
            <Button
              type="submit"
              form={`${id}-form`}
              disabled={saving || !template || !name.trim()}
            >
              {saving ? labels.creatingBot : labels.createBot}
            </Button>
          </footer>
        )}
      </div>
    </>
  );
}

async function saveBot(
  client: StelisClient,
  settings: Record<string, unknown>,
  instance?: Pick<BotInstance, "id" | "version">,
) {
  const saved = await sendForResult(client, {
    kind: "command",
    type: instance ? UpdateBot.name : CreateBot.name,
    payload: instance
      ? { ...settings, id: instance.id, version: instance.version }
      : settings,
  });
  return saved as BotInstance;
}
