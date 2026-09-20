import { useEffect, useId, useRef, useState } from "react";
import { requestJson, StelisError } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { ChatBotTemplate, ChatRegistry } from "./dynamic-chat-bots.js";
import type { BotTrigger } from "../stelisEvents.js";
import { ChatBotTriggers } from "./chat-bot-triggers.js";
import {
  ChatBotConfigField,
  configDefaults,
  configFieldKind,
  parseConfigFields,
} from "./chat-bot-config-field.js";
import { ChatBotPromptLabel } from "./chat-bot-prompt-label.js";
import { ChatBotCommandPreview, useBotCommandPreview } from "./chat-bot-command-preview.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { defaultBotAvatar, randomBotAvatar } from "../bots/bot-avatars.js";
import { ChatBotAvatarPicker } from "./chat-bot-avatar-picker.js";

export function ChatCreateBot({
  templates,
  registry,
  labels,
  onCancel,
  onSaved,
  instance,
}: {
  templates: readonly ChatBotTemplate[];
  registry: ChatRegistry;
  labels: ChatLabels;
  onCancel(): void;
  onSaved(instance: DynamicBotInstance): void;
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
  const [values, setValues] = useState<Record<string, unknown>>(() => ({
    ...configDefaults(properties, required),
    ...Object.fromEntries(
      Object.entries(instance?.config ?? {}).map(([key, value]) => [
        key,
        properties[key] && configFieldKind(properties[key]) === "json"
          ? JSON.stringify(value, null, 2)
          : value,
      ]),
    ),
  }));
  const [newSessionPrompt, setNewSessionPrompt] = useState(
    instance?.newSessionPrompt ?? template?.newSessionPrompt ?? "",
  );
  const [reopenedSessionPrompt, setReopenedSessionPrompt] = useState(
    instance?.reopenedSessionPrompt ?? template?.reopenedSessionPrompt ?? "",
  );
  const [triggers, setTriggers] = useState<BotTrigger[]>(instance?.triggers ?? []);
  const invalidTriggers = triggers.some(
    (trigger) => trigger.type.trim() === "" || trigger.message.trim() === "",
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [withinMs, setWithinMs] = useState(String(instance?.withinMs ?? template?.withinMs ?? 0));
  const parsedWithinMs = Number(withinMs);
  const invalidWithinMs =
    Boolean(template?.reopens) &&
    (!withinMs.trim() || !Number.isFinite(parsedWithinMs) || parsedWithinMs < 0);
  const parsedConfig = parseConfigFields(properties, required, values, labels.invalidConfigJson);
  // Triggers stay out of the preview body: they do not shape the command.
  const settings = {
    name: name.trim() || "preview",
    avatar,
    template: templateName,
    config: parsedConfig.config,
    newSessionPrompt,
    reopenedSessionPrompt,
    ...(template?.reopens ? { withinMs: parsedWithinMs } : {}),
  };
  const input = { ...settings, ...(triggers.length > 0 ? { triggers } : {}) };
  const preview = useBotCommandPreview(
    Object.keys(parsedConfig.issues).length || invalidWithinMs || !template ? null : settings,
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
    setWithinMs(String(next.withinMs ?? 0));
    setAdvancedOpen(false);
    setNewSessionPrompt(next.newSessionPrompt ?? "");
    setReopenedSessionPrompt(next.reopenedSessionPrompt ?? "");
    setValues(configDefaults(next.configurable.properties ?? {}, next.configurable.required ?? []));
    setError("");
    setIssues({});
  };
  const submit = async () => {
    if (submitting.current || !template) return;
    setError("");
    setIssues({});
    const invalid = { ...parsedConfig.issues };
    if (invalidWithinMs) {
      invalid.withinMs = labels.invalidWithinMs;
      setAdvancedOpen(true);
    }
    if (invalidTriggers) invalid.triggers = labels.invalidTrigger;
    if (!name.trim()) {
      setError(labels.botNameRequired);
      nameInput.current?.focus();
      return;
    }
    if (Object.keys(invalid).length) {
      setIssues(invalid);
      setError(labels.checkBotSettings);
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      const saved = await requestJson<DynamicBotInstance>(
        client.url,
        instance ? `/api/bots/${encodeURIComponent(instance.id)}` : "/api/bots",
        {
          method: instance ? "PUT" : "POST",
          body: JSON.stringify(instance ? { ...input, version: instance.version } : input),
        },
      );
      if (mounted.current) onSaved(saved);
    } catch (failure) {
      if (!mounted.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : instance
            ? labels.editBotFailed
            : labels.createBotFailed,
      );
      if (failure instanceof StelisError && Array.isArray(failure.details)) {
        for (const issue of failure.details) {
          if (!Array.isArray(issue.path) || typeof issue.message !== "string") continue;
          const key = issue.path[0] === "config" ? issue.path[1] : issue.path[0];
          if (typeof key === "string") invalid[key] = issue.message;
        }
        setIssues(invalid);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <div className="stelis-chat-title">
          <strong>{instance ? labels.editBot : labels.newBot}</strong>
          <small>{instance ? labels.editBotHelp : labels.createBotHelp}</small>
        </div>
        <button
          type="button"
          aria-label={labels.cancelCreateBot}
          disabled={saving}
          onClick={onCancel}
        >
          ×
        </button>
      </header>
      <div className="stelis-chat-create-layout">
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
              <section className="stelis-chat-create-section">
                <div className="stelis-chat-config-field">
                  <label htmlFor={id}>{labels.botName}</label>
                  <div className="stelis-chat-bot-identity">
                    <ChatBotAvatarPicker
                      value={avatar}
                      onChange={setAvatar}
                      label={labels.botAvatar}
                      disabled={saving}
                    />
                    <input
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
                  <ChatBotPromptLabel
                    htmlFor={`${id}-new-prompt`}
                    title={labels.newSessionPrompt}
                    labels={labels}
                    preview={preview}
                  />
                  <textarea
                    id={`${id}-new-prompt`}
                    rows={5}
                    value={newSessionPrompt}
                    onChange={(event) => setNewSessionPrompt(event.target.value)}
                  />
                </div>
              </section>
              <section className="stelis-chat-create-section stelis-chat-create-compact">
                <h3>{labels.botSettings}</h3>
                <div className="stelis-chat-config-field">
                  <span id={`${id}-template`} className="stelis-chat-config-label">
                    {labels.botTemplate}
                  </span>
                  <div
                    className="stelis-chat-config-options"
                    role="radiogroup"
                    aria-labelledby={`${id}-template`}
                  >
                    {templates.map((entry) => (
                      <label key={entry.name}>
                        <input
                          type="radio"
                          name={`${id}-template`}
                          checked={entry.name === templateName}
                          onChange={() => choose(entry)}
                        />
                        <span>{entry.name}</span>
                      </label>
                    ))}
                  </div>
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
                  />
                ))}
              </section>
              {template?.reopens && (
                <section className="stelis-chat-create-section stelis-chat-advanced">
                  <button
                    type="button"
                    className="stelis-chat-advanced-toggle"
                    aria-expanded={advancedOpen}
                    aria-controls={`${id}-advanced`}
                    onClick={() => setAdvancedOpen((open) => !open)}
                  >
                    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                      <path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                    {labels.advancedBotOptions}
                  </button>
                  <div
                    id={`${id}-advanced`}
                    hidden={!advancedOpen}
                    className="stelis-chat-advanced-fields"
                  >
                    <div className="stelis-chat-config-field">
                      <ChatBotPromptLabel
                        htmlFor={`${id}-reopen-prompt`}
                        title={labels.reopenedSessionPrompt}
                        labels={labels}
                        preview={preview}
                      />
                      <textarea
                        id={`${id}-reopen-prompt`}
                        rows={4}
                        value={reopenedSessionPrompt}
                        onChange={(event) => setReopenedSessionPrompt(event.target.value)}
                      />
                    </div>
                    <div className="stelis-chat-config-field">
                      <label htmlFor={`${id}-within-ms`}>{labels.reopenWithinMs}</label>
                      <input
                        id={`${id}-within-ms`}
                        type="number"
                        disabled={!advancedOpen}
                        min={0}
                        step="any"
                        value={withinMs}
                        aria-describedby={`${id}-within-help${issues.withinMs ? ` ${id}-within-error` : ""}`}
                        aria-invalid={Boolean(issues.withinMs)}
                        onChange={(event) => setWithinMs(event.target.value)}
                      />
                      <p id={`${id}-within-help`}>{labels.reopenWithinMsHelp}</p>
                      {issues.withinMs && (
                        <p id={`${id}-within-error`} className="stelis-chat-config-error">
                          {issues.withinMs}
                        </p>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </fieldset>
          </div>
        </form>
        <aside className="stelis-chat-create-reference" aria-label={labels.triggers}>
          <ChatBotTriggers
            triggers={triggers}
            onChange={(next) => {
              setTriggers(next);
              setIssues(({ triggers: _, ...rest }) => rest);
            }}
            registry={registry}
            labels={labels}
            disabled={saving}
            error={issues.triggers}
          />
        </aside>
        <footer className="stelis-chat-create-actions">
          <ChatBotCommandPreview preview={preview} labels={labels} />
          {error && (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" disabled={saving} onClick={onCancel}>
            {labels.cancelCreateBot}
          </button>
          <button type="submit" form={`${id}-form`} disabled={saving || !template || !name.trim()}>
            {saving
              ? instance
                ? labels.savingBot
                : labels.creatingBot
              : instance
                ? labels.saveBot
                : labels.createBot}
          </button>
        </footer>
      </div>
    </>
  );
}
