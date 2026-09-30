import { ChatFieldOptions } from "./chat-field-options.js";
import { Button } from "./ui/button.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Label } from "./ui/label.js";
import { NativeSelect, NativeSelectOption, NativeSelectOptGroup } from "./ui/native-select.js";
import { useId, useRef, useState } from "react";
import type { BotTrigger } from "../stelisEvents.js";
import type { ChatLabels } from "./chat.js";
import type { BotConfigSchema, ChatRegistry, RegistryEntry } from "./dynamic-chat-bots.js";
import { configFieldKind } from "./chat-bot-config-field.js";

type Where = NonNullable<BotTrigger["where"]>;
type WhereValue = Where[string];

const choiceValue = (trigger: Pick<BotTrigger, "kind" | "type">) =>
  `${trigger.kind}:${trigger.type}`;

const entryFor = (registry: ChatRegistry, trigger: Pick<BotTrigger, "kind" | "type">) =>
  (trigger.kind === "event" ? registry.events : registry.commands).find(
    (entry) => entry.name === trigger.type,
  );

const propertiesOf = (entry: RegistryEntry | undefined): Record<string, BotConfigSchema> =>
  entry?.schema.properties ?? {};

export function defaultTriggerMessage(entry: RegistryEntry | undefined): string {
  const fields = Object.keys(propertiesOf(entry));
  return fields.length === 0
    ? "{{type}}:\n{{payload}}"
    : ["{{type}}", ...fields.map((field) => `${field}: {{payload.${field}}}`)].join("\n");
}

const blank = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.trim() === "");

const kindOf = (schema: BotConfigSchema | undefined) =>
  schema ? configFieldKind(schema) : "string";

const commandFor = (registry: ChatRegistry, send: NonNullable<BotTrigger["send"]>) =>
  entryFor(registry, { kind: "command", type: send.type });

export const invalidTriggerFilter = (trigger: BotTrigger) =>
  Object.entries(trigger.where ?? {}).some(([field, value]) => blank(field) || blank(value));

export const invalidTriggerCommand = (trigger: BotTrigger, registry: ChatRegistry) => {
  const { send } = trigger;
  if (!send) return false;
  return (commandFor(registry, send)?.schema.required ?? []).some((field) =>
    blank(send.payload[field]),
  );
};

function parseCommandField(text: string, schema: BotConfigSchema | undefined): WhereValue {
  const kind = kindOf(schema);
  if (kind === "boolean" && (text === "true" || text === "false")) return text === "true";
  return kind === "number" || kind === "enum" ? parseScalar(text, schema) : text;
}

function renameKey(where: Where, from: string, to: string): Where {
  return Object.fromEntries(
    Object.entries(where).map(([key, value]) => (key === from ? [to, value] : [key, value])),
  );
}

function scalarText(value: WhereValue): string {
  return Array.isArray(value) ? JSON.stringify(value) : String(value);
}

function parseScalar(text: string, schema: BotConfigSchema | undefined): WhereValue {
  if (kindOf(schema) === "number") {
    const parsed = Number(text);
    return text.trim() !== "" && Number.isFinite(parsed) ? parsed : text;
  }
  if (text.trimStart().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (
        Array.isArray(parsed) &&
        parsed.every((item) => ["string", "number", "boolean"].includes(typeof item))
      )
        return parsed as WhereValue;
    } catch {}
  }
  return text;
}

function FilterValue({
  id,
  schema,
  value,
  disabled,
  labels,
  onChange,
}: {
  id: string;
  schema: BotConfigSchema | undefined;
  value: WhereValue;
  disabled: boolean;
  labels: ChatLabels;
  onChange(value: WhereValue): void;
}) {
  const lookup = schema?.["x-stelis-options"];
  if (lookup)
    return (
      <ChatFieldOptions
        id={id}
        source={lookup}
        value={scalarText(value)}
        disabled={disabled}
        invalid={blank(value)}
        labels={labels}
        onChange={(text) => onChange(parseScalar(text, schema))}
      />
    );
  const kind = kindOf(schema);
  if (kind === "enum" || kind === "boolean") {
    const choices: WhereValue[] =
      kind === "boolean" ? [true, false] : (schema!.enum as WhereValue[]);
    const at = choices.findIndex((choice) => choice === value);
    return (
      <NativeSelect
        id={id}
        aria-label={labels.triggerFilterValue}
        aria-invalid={at === -1 || undefined}
        value={at === -1 ? "" : String(at)}
        disabled={disabled}
        onChange={(event) => onChange(choices[Number(event.target.value)]!)}
      >
        {at === -1 && <NativeSelectOption value="">—</NativeSelectOption>}
        {choices.map((choice, index) => (
          <NativeSelectOption key={index} value={String(index)}>
            {String(choice)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  }
  return (
    <Input
      id={id}
      type={kind === "number" && !Array.isArray(value) ? "number" : "text"}
      aria-label={labels.triggerFilterValue}
      aria-invalid={blank(value) || undefined}
      value={scalarText(value)}
      disabled={disabled}
      onChange={(event) => onChange(parseScalar(event.target.value, schema))}
    />
  );
}

type Send = NonNullable<BotTrigger["send"]>;

function SendFields({
  id,
  send,
  registry,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  send: Send;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  onChange(send: Send): void;
}) {
  const command = commandFor(registry, send);
  const fields = Object.entries(command?.schema.properties ?? {});
  const required = command?.schema.required ?? [];
  return (
    <div className="stelis-chat-trigger-send">
      <Label htmlFor={`${id}-command`}>{labels.triggerCommand}</Label>
      <NativeSelect
        id={`${id}-command`}
        value={send.type}
        disabled={disabled}
        onChange={(event) => onChange({ type: event.target.value, payload: {} })}
      >
        {!command && <NativeSelectOption value={send.type}>{send.type || "—"}</NativeSelectOption>}
        {registry.commands.map((choice) => (
          <NativeSelectOption key={choice.name} value={choice.name}>
            {choice.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {fields.length === 0 ? (
        <p>{labels.triggerNoCommandFields}</p>
      ) : (
        fields.map(([name, schema]) => {
          const value = send.payload[name];
          const lookup = schema["x-stelis-options"];
          const fieldId = `${id}-send-${name}`;
          const invalid = required.includes(name) && blank(value);
          const set = (text: string) => {
            const { [name]: _, ...rest } = send.payload;
            onChange({
              type: send.type,
              payload: text === "" ? rest : { ...rest, [name]: parseCommandField(text, schema) },
            });
          };
          return (
            <div key={name} className="stelis-chat-trigger-field">
              <Label htmlFor={fieldId}>
                {name}
                {required.includes(name) ? "" : ` (${labels.optionalBotSetting})`}
              </Label>
              {lookup && (value === undefined || typeof value === "string") ? (
                <ChatFieldOptions
                  id={fieldId}
                  source={lookup}
                  value={value ?? ""}
                  invalid={invalid}
                  disabled={disabled}
                  labels={labels}
                  onChange={set}
                />
              ) : (
                <Input
                  id={fieldId}
                  type="text"
                  aria-invalid={invalid || undefined}
                  value={
                    value === undefined
                      ? ""
                      : typeof value === "string"
                        ? value
                        : JSON.stringify(value)
                  }
                  disabled={disabled}
                  onChange={(event) => set(event.target.value)}
                />
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

export function ChatBotTriggers({
  triggers,
  onChange,
  registry,
  labels,
  disabled,
  error,
}: {
  triggers: readonly BotTrigger[];
  onChange(triggers: BotTrigger[]): void;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  error?: string;
}) {
  const id = useId();
  const [notes, setNotes] = useState<(string | undefined)[]>([]);
  // Row keys follow the trigger object through edits so field state survives removals above it.
  const keys = useRef({ map: new WeakMap<BotTrigger, number>(), next: 0 }).current;
  const keyOf = (trigger: BotTrigger) => {
    let key = keys.map.get(trigger);
    if (key === undefined) keys.map.set(trigger, (key = keys.next++));
    return key;
  };
  const templates = registry.triggerTemplates ?? [];
  const firstCommand = registry.commands[0]?.name;
  const groups = [
    {
      kind: "event" as const,
      label: labels.triggerEvents,
      entries: registry.events,
    },
    {
      kind: "command" as const,
      label: labels.triggerCommands,
      entries: registry.commands,
    },
  ];
  const first = registry.events[0]
    ? { kind: "event" as const, type: registry.events[0].name }
    : firstCommand !== undefined
      ? { kind: "command" as const, type: firstCommand }
      : undefined;
  const update = (index: number, patch: Partial<BotTrigger>) =>
    onChange(
      triggers.map((trigger, at) => {
        if (at !== index) return trigger;
        const next = { ...trigger, ...patch };
        keys.map.set(next, keyOf(trigger));
        return next;
      }),
    );
  const setNote = (index: number, note: string | undefined) =>
    setNotes((previous) => {
      const next = [...previous];
      next[index] = note;
      return next;
    });
  const remove = (index: number) => {
    setNotes((previous) => previous.filter((_, at) => at !== index));
    onChange(triggers.filter((_, at) => at !== index));
  };
  const addFromTemplate = (name: string) => {
    const template = templates.find((candidate) => candidate.name === name);
    if (!template) return;
    setNote(triggers.length, template.description);
    onChange([...triggers, structuredClone(template.trigger)]);
  };
  const addButton =
    first === undefined ? null : (
      <div className="stelis-chat-trigger-add">
        <Button
          variant="ghost"
          type="button"
          className="stelis-chat-add-trigger"
          disabled={disabled}
          onClick={() =>
            onChange([
              ...triggers,
              { ...first, message: defaultTriggerMessage(entryFor(registry, first)) },
            ])
          }
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M8 3v10M3 8h10"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          {labels.addTrigger}
        </Button>
        {templates.length > 0 && (
          <NativeSelect
            className="stelis-chat-trigger-template"
            aria-label={labels.addTriggerFromTemplate}
            value=""
            disabled={disabled}
            onChange={(event) => addFromTemplate(event.target.value)}
          >
            <NativeSelectOption value="" disabled>
              {labels.addTriggerFromTemplate}
            </NativeSelectOption>
            {templates.map((template) => (
              <NativeSelectOption
                key={template.name}
                value={template.name}
                title={template.description}
              >
                {template.title}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </div>
    );
  return (
    <section className="stelis-chat-triggers" aria-label={labels.triggers}>
      <header>
        <h3>{labels.triggers}</h3>
        {triggers.length > 0 && addButton}
      </header>
      {triggers.length === 0 ? (
        <div className="stelis-chat-triggers-empty">
          <p>{first === undefined ? labels.noTriggerTypes : labels.noTriggers}</p>
          {addButton}
        </div>
      ) : (
        <ol className="stelis-chat-trigger-list">
          {triggers.map((trigger, index) => {
            const entry = entryFor(registry, trigger);
            const properties = propertiesOf(entry);
            const where = Object.entries(trigger.where ?? {});
            const unused = Object.keys(properties).filter(
              (field) => !where.some(([key]) => key === field),
            );
            const setWhere = (next: Where) =>
              update(index, { where: Object.keys(next).length === 0 ? undefined : next });
            return (
              <li key={keyOf(trigger)} className="stelis-chat-trigger">
                <div className="stelis-chat-trigger-head">
                  <Label className="st:sr-only" htmlFor={`${id}-${index}-type`}>
                    {labels.triggerOn}
                  </Label>
                  <NativeSelect
                    id={`${id}-${index}-type`}
                    value={choiceValue(trigger)}
                    disabled={disabled}
                    onChange={(event) => {
                      const [kind, ...rest] = event.target.value.split(":");
                      const next = { kind: kind as BotTrigger["kind"], type: rest.join(":") };
                      const patch: Partial<BotTrigger> = { ...next, where: undefined };
                      if (
                        trigger.message === "" ||
                        trigger.message === defaultTriggerMessage(entry)
                      )
                        patch.message = defaultTriggerMessage(entryFor(registry, next));
                      setNote(index, undefined);
                      update(index, patch);
                    }}
                  >
                    {!entry && (
                      <NativeSelectOption value={choiceValue(trigger)}>
                        {trigger.type || "—"}
                      </NativeSelectOption>
                    )}
                    {groups.map((candidate) =>
                      candidate.entries.length === 0 ? null : (
                        <NativeSelectOptGroup key={candidate.kind} label={candidate.label}>
                          {candidate.entries.map((choice) => (
                            <NativeSelectOption
                              key={choice.name}
                              value={choiceValue({ kind: candidate.kind, type: choice.name })}
                            >
                              {choice.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelectOptGroup>
                      ),
                    )}
                  </NativeSelect>
                  <Button
                    variant="ghost"
                    type="button"
                    className="stelis-chat-trigger-remove"
                    aria-label={`${labels.removeTrigger}: ${trigger.type}`}
                    disabled={disabled}
                    onClick={() => remove(index)}
                  >
                    ×
                  </Button>
                </div>
                {notes[index] && <p className="stelis-chat-trigger-note">{notes[index]}</p>}
                <div className="stelis-chat-trigger-filters">
                  <div className="stelis-chat-trigger-filters-head">
                    <span>{labels.triggerFilters}</span>
                    <Button
                      variant="ghost"
                      type="button"
                      className="stelis-chat-add-trigger"
                      disabled={disabled}
                      onClick={() => setWhere({ ...(trigger.where ?? {}), [unused[0] ?? ""]: "" })}
                    >
                      {labels.addTriggerFilter}
                    </Button>
                  </div>
                  {where.map(([field, value], at) => {
                    const schema = properties[field];
                    const fieldId = `${id}-${index}-where-${at}`;
                    const fieldProps = {
                      id: `${fieldId}-field`,
                      "aria-label": labels.triggerFilterField,
                      "aria-invalid": blank(field) || undefined,
                      value: field,
                      disabled,
                      onChange: (event: { target: { value: string } }) =>
                        setWhere(renameKey(trigger.where!, field, event.target.value)),
                    };
                    return (
                      <div key={field} className="stelis-chat-trigger-filter">
                        {Object.keys(properties).length > 0 ? (
                          <NativeSelect {...fieldProps}>
                            {!schema && (
                              <NativeSelectOption value={field}>{field || "—"}</NativeSelectOption>
                            )}
                            {Object.keys(properties).map((name) => (
                              <NativeSelectOption
                                key={name}
                                value={name}
                                disabled={name !== field && where.some(([key]) => key === name)}
                              >
                                {name}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        ) : (
                          <Input type="text" {...fieldProps} />
                        )}
                        <span aria-hidden="true">=</span>
                        <FilterValue
                          id={`${fieldId}-value`}
                          schema={schema}
                          value={value}
                          disabled={disabled}
                          labels={labels}
                          onChange={(next) => setWhere({ ...trigger.where, [field]: next })}
                        />
                        <Button
                          variant="ghost"
                          type="button"
                          className="stelis-chat-trigger-remove"
                          aria-label={`${labels.removeTriggerFilter}: ${field}`}
                          disabled={disabled}
                          onClick={() => {
                            const { [field]: _, ...rest } = trigger.where!;
                            setWhere(rest);
                          }}
                        >
                          ×
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <div className="stelis-chat-trigger-action">
                  <Label htmlFor={`${id}-${index}-action`}>{labels.triggerAction}</Label>
                  <NativeSelect
                    id={`${id}-${index}-action`}
                    value={trigger.send ? "send" : "message"}
                    disabled={disabled || (firstCommand === undefined && !trigger.send)}
                    onChange={(event) =>
                      update(
                        index,
                        event.target.value === "send"
                          ? { message: undefined, send: { type: firstCommand ?? "", payload: {} } }
                          : { send: undefined, message: defaultTriggerMessage(entry) },
                      )
                    }
                  >
                    <NativeSelectOption value="message">
                      {labels.triggerActionMessage}
                    </NativeSelectOption>
                    <NativeSelectOption value="send">{labels.triggerActionSend}</NativeSelectOption>
                  </NativeSelect>
                </div>
                {trigger.send ? (
                  <SendFields
                    id={`${id}-${index}`}
                    send={trigger.send}
                    registry={registry}
                    labels={labels}
                    disabled={disabled}
                    onChange={(send) => update(index, { send })}
                  />
                ) : (
                  <div className="stelis-chat-trigger-message">
                    <Label htmlFor={`${id}-${index}-message`}>{labels.triggerMessage}</Label>
                    <Textarea
                      id={`${id}-${index}-message`}
                      rows={4}
                      value={trigger.message ?? ""}
                      disabled={disabled}
                      onChange={(event) => update(index, { message: event.target.value })}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {error && (
        <p className="stelis-chat-config-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
