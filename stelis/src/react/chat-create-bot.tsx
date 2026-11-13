import { Button } from "./ui/button.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Label } from "./ui/label.js";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { requestJson, StelisError } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { ChatBotTemplate, ChatRegistry, TriggerList } from "./dynamic-chat-bots.js";
import { ChatBotTriggers } from "./chat-triggers.js";
import {
  ChatBotConfigField,
  configDefaults,
  configFormValues,
  detailIssues,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import { ChatBotPromptHelp } from "./chat-bot-prompt-help.js";
import { ChatBotSelect } from "./chat-bot-select.js";
import { ChatBotCommandPreview, useBotCommandPreview } from "./chat-bot-command-preview.js";
import type { DynamicBotInstance } from "../core/bots/dynamic-bot-registry.js";
import { defaultBotAvatar, randomBotAvatar } from "../core/bots/bot-avatars.js";
import { ChatBotAvatarPicker } from "./chat-bot-avatar-picker.js";
import { ChatBotSessionReuse, useSessionReuse } from "./chat-bot-session-reuse.js";

type Tab = "profile" | "commands" | "triggers";

const tabFor = (key: string): Tab =>
  key === "name" || key === "avatar" || key === "newSessionPrompt" ? "profile" : "commands";

export function ChatCreateBot({
  templates,
  registry,
  triggers,
  instances,
  labels,
  onCancel,
  onClose,
  onSaved,
  onTriggersSaved,
  instance,
}: {
  templates: readonly ChatBotTemplate[];
  registry: ChatRegistry;
  triggers: TriggerList;
  instances: Record<string, DynamicBotInstance>;
  labels: ChatLabels;
  onCancel(): void;
  onClose(): void;
  onSaved(instance: DynamicBotInstance): void;
  onTriggersSaved(list: TriggerList): void;
  instance?: DynamicBotInstance;
}) {
  const client = useStelisClient();
  const id = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(instance?.name ?? "");
  const [avatar, setAvatar] = useState(() =>
    instance ? (instance.avatar ?? defaultBotAvatar(instance.id)) : randomBotAvatar(),
  );
  const [templateName, setTemplateName] = useState(instance?.template ?? templates[0]?.name ?? "");
  const template = templates.find((entry) => entry.name === templateName);
  const properties = template?.configurable.properties ?? {};
  const required = template?.configurable.required ?? [];
  const [values, setValues] = useState(() =>
    configFormValues(properties, required, instance?.config ?? {}),
  );
  const [newSessionPrompt, setNewSessionPrompt] = useState(
    instance?.newSessionPrompt ?? template?.newSessionPrompt ?? "",
  );
  const [tab, setTab] = useState<Tab>("profile");
  const reuse = useSessionReuse(
    instance?.withinMs ?? template?.withinMs ?? 0,
    Boolean(template?.reopens),
  );
  const parsedConfig = parseConfigFields(properties, required, values, labels.invalidConfigJson);
  const settings = {
    name: name.trim() || "preview",
    avatar,
    template: templateName,
    config: parsedConfig.config,
    newSessionPrompt,
    ...(template?.reopens ? { withinMs: reuse.withinMs } : {}),
  };
  const preview = useBotCommandPreview(
    Object.keys(parsedConfig.issues).length || reuse.invalid || !template ? null : settings,
    labels,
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
    reuse.reset(next.withinMs ?? 0);
    setNewSessionPrompt(next.newSessionPrompt ?? "");
    setValues(configDefaults(next.configurable.properties ?? {}, next.configurable.required ?? []));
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
    if (reuse.invalid) {
      invalid.withinMs = labels.invalidReuseMinutes;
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
      setTab(tabFor(Object.keys(invalid)[0]!));
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      onSaved(await saveBot(client.url, settings, instance));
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
    const first = Object.keys(invalid)[0];
    if (first !== undefined) {
      setTab(tabFor(first));
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <ChatBackButton label={labels.back} disabled={saving} onClick={onCancel} />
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
              ["triggers", labels.triggers],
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
                  <Label htmlFor={`${id}-new-prompt`}>{labels.newSessionPrompt}</Label>
                  <Textarea
                    id={`${id}-new-prompt`}
                    rows={14}
                    value={newSessionPrompt}
                    onChange={(event) => setNewSessionPrompt(event.target.value)}
                  />
                  <ChatBotPromptHelp
                    title={labels.newSessionPrompt}
                    labels={labels}
                    preview={preview}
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
                <section className="stelis-chat-create-section stelis-chat-create-compact">
                  <div className="stelis-chat-config-field">
                    <Label htmlFor={`${id}-template`}>{labels.botTemplate}</Label>
                    <ChatBotSelect
                      id={`${id}-template`}
                      choices={templates.map((entry) => entry.name)}
                      value={templateName}
                      onChange={(name) => choose(templates.find((entry) => entry.name === name)!)}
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
                      onChange={(value) => setValues((previous) => ({ ...previous, [key]: value }))}
                      error={issues[key]}
                      optionalLabel={labels.optionalBotSetting}
                      jsonLabel={labels.botSettingJson}
                      moreLabel={labels.moreSettingOptions}
                    />
                  ))}
                  {template?.reopens && (
                    <ChatBotSessionReuse
                      id={id}
                      reuse={reuse}
                      defaultWithinMs={template.withinMs ?? 0}
                      error={issues.withinMs}
                      labels={labels}
                      onPerMessageChange={() =>
                        setIssues((previous) =>
                          Object.fromEntries(
                            Object.entries(previous).filter(([key]) => key !== "withinMs"),
                          ),
                        )
                      }
                    />
                  )}
                </section>
                <ChatBotCommandPreview
                  preview={preview}
                  reopen={Boolean(template?.reopens) && !reuse.perMessage}
                  labels={labels}
                />
              </div>
              <div id={`${id}-triggers`} hidden={tab !== "triggers"}>
                {instance ? (
                  <ChatBotTriggers
                    bot={{ id: instance.id, name, avatar }}
                    triggers={triggers}
                    instances={instances}
                    registry={registry}
                    labels={labels}
                    disabled={saving}
                    onSaved={onTriggersSaved}
                  />
                ) : (
                  <section className="stelis-chat-triggers" aria-label={labels.triggers}>
                    <header>
                      <h3>{labels.triggers}</h3>
                    </header>
                    <p className="stelis-chat-empty" role="status">
                      {labels.triggersAfterSave}
                    </p>
                  </section>
                )}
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
          <Button variant="ghost" type="button" disabled={saving} onClick={onCancel}>
            {labels.cancelCreateBot}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={saving || !template || !name.trim()}>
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

function saveBot(url: string, settings: Record<string, unknown>, instance?: DynamicBotInstance) {
  return requestJson<DynamicBotInstance>(
    url,
    instance ? `/api/bots/${encodeURIComponent(instance.id)}` : "/api/bots",
    {
      method: instance ? "PUT" : "POST",
      body: JSON.stringify(instance ? { ...settings, version: instance.version } : settings),
    },
  );
}
