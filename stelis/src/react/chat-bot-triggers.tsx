import { ChatFieldOptions } from "./chat-field-options.js";
import { Button } from "./ui/button.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { CheckIcon, EllipsisVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "./ui/combobox.js";
import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { isReservedEventName } from "../event-store/event.js";
import { ChatMessageSent, SendChatMessage, SendBotReply, type Trigger } from "../stelisEvents.js";
import type { ChatLabels } from "./chat.js";
import type { BotConfigSchema, ChatRegistry, RegistryEntry } from "./dynamic-chat-bots.js";
import { defaultBotAvatar, type BotAvatarId } from "../bots/bot-avatars.js";
import { CHAT_BOT_AVATARS } from "./chat-bot-avatars.js";
import { configFieldKind } from "./chat-bot-config-field.js";

// A saved trigger carries its id; a new one has none until the server mints it.
export type EditableTrigger = Trigger & { id?: string };

type On = Trigger["on"];
type Where = NonNullable<On["where"]>;
type WhereValue = Where[string];
type Dispatch = Trigger["dispatch"];

// A dispatch whose type is empty is a sentence with no action yet.
const NO_DISPATCH: Dispatch = { type: "", payload: {} };

const choiceValue = (on: Pick<On, "kind" | "type">) => `${on.kind}:${on.type}`;

const entryFor = (registry: ChatRegistry, on: Pick<On, "kind" | "type">) =>
  (on.kind === "event" ? registry.events : registry.commands).find(
    (entry) => entry.name === on.type,
  );

const commandFor = (registry: ChatRegistry, type: string) =>
  registry.commands.find((entry) => entry.name === type);

const propertiesOf = (entry: RegistryEntry | undefined): Record<string, BotConfigSchema> =>
  entry?.schema.properties ?? {};

// The `bot` field of a system type names one of the saved bots.
const isBotField = (type: string, field: string) => field === "bot" && isReservedEventName(type);

function defaultTriggerMessage(entry: RegistryEntry | undefined): string {
  const fields = Object.keys(propertiesOf(entry));
  return fields.length === 0
    ? "{{type}}:\n{{payload}}"
    : ["{{type}}", ...fields.map((field) => `${field}: {{payload.${field}}}`)].join("\n");
}

const blank = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.trim() === "");

const kindOf = (schema: BotConfigSchema | undefined) =>
  schema ? configFieldKind(schema) : "string";

const invalidFilter = (trigger: Trigger) =>
  Object.entries(trigger.on.where ?? {}).some(([field, value]) => blank(field) || blank(value));

const invalidCommand = (trigger: Trigger, registry: ChatRegistry) =>
  (commandFor(registry, trigger.dispatch.type)?.schema.required ?? []).some((field) =>
    blank(trigger.dispatch.payload[field]),
  );

const isMessageToBot = (dispatch: Dispatch) => dispatch.type === SendChatMessage.name;

const isPickableCommand = (entry: { name: string }) =>
  entry.name !== SendChatMessage.name && entry.name !== SendBotReply.name;

const messageToBotFields = ["bot"];

export function triggerIssue(
  trigger: Trigger,
  registry: ChatRegistry,
  labels: ChatLabels,
): string | undefined {
  if (blank(trigger.on.type) || blank(trigger.dispatch.type)) return labels.invalidTrigger;
  if (invalidFilter(trigger)) return labels.invalidTriggerFilter;
  if (invalidCommand(trigger, registry)) return labels.invalidTriggerCommand;
  return undefined;
}

/** Whether the trigger filters on the bot or sends it a chat message. */
export function mentionsBot(trigger: Trigger, botId: string): boolean {
  const filtered = trigger.on.where?.["bot"];
  if (Array.isArray(filtered) ? filtered.includes(botId) : filtered === botId) return true;
  return (
    trigger.dispatch.type === SendChatMessage.name && trigger.dispatch.payload["bot"] === botId
  );
}

function parseCommandField(text: string, schema: BotConfigSchema | undefined): WhereValue {
  const kind = kindOf(schema);
  if (kind === "boolean" && (text === "true" || text === "false")) return text === "true";
  return kind === "number" || kind === "enum" ? parseScalar(text, schema) : text;
}

function scalarText(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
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

function joinWith(nodes: ReactNode[], separator: string): ReactNode {
  return nodes.map((node, index) => (
    <Fragment key={index}>
      {index > 0 && ` ${separator} `}
      {node}
    </Fragment>
  ));
}

interface Choice {
  value: string;
  label: string;
}

interface SelectChoice {
  value: string;
  label: ReactNode;
}

export interface TriggerBot {
  id: string;
  name: string;
  avatar: BotAvatarId;
}

// A bot the list does not know still renders, by its id.
const botFor = (bots: readonly TriggerBot[], id: string): TriggerBot =>
  bots.find((bot) => bot.id === id) ?? { id, name: id, avatar: defaultBotAvatar(id) };

function BotMention({ bot, labels }: { bot: TriggerBot; labels: ChatLabels }) {
  const src = CHAT_BOT_AVATARS.find((entry) => entry.id === bot.avatar)?.src;
  const name = bot.name.trim();
  return (
    <span className="stelis-chat-mention">
      {src && <img src={src} alt="" />}
      {name ? `@${name}` : labels.unnamedBot}
    </span>
  );
}

function BotValue({
  value,
  bots,
  labels,
}: {
  value: unknown;
  bots: readonly TriggerBot[];
  labels: ChatLabels;
}) {
  const ids = Array.isArray(value) ? value : [value];
  return joinWith(
    ids.map((id) =>
      typeof id === "string" && id !== "" ? (
        <BotMention bot={botFor(bots, id)} labels={labels} />
      ) : (
        <code>—</code>
      ),
    ),
    labels.triggerOr,
  );
}

function BotPicker({
  id,
  value,
  bots,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  value: unknown;
  bots: readonly TriggerBot[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(bot: string): void;
}) {
  const current = typeof value === "string" ? value : "";
  const choices = [
    ...(current !== "" && !bots.some((bot) => bot.id === current) ? [botFor(bots, current)] : []),
    ...bots,
  ];
  return (
    <InlineSelect
      id={id}
      label={labels.triggerBot}
      value={current}
      choices={choices.map((bot) => ({
        value: bot.id,
        label: <BotMention bot={bot} labels={labels} />,
      }))}
      invalid={current === ""}
      disabled={disabled}
      className="stelis-chat-trigger-bot"
      onChange={onChange}
    />
  );
}

interface ChoiceGroup {
  label?: string;
  items: Choice[];
}

function InlineSelect({
  id,
  label,
  value,
  choices,
  placeholder = "—",
  invalid,
  disabled,
  className,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  choices: SelectChoice[];
  placeholder?: string;
  invalid?: boolean;
  disabled: boolean;
  className?: string;
  onChange(value: string): void;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => next !== null && onChange(String(next))}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        className={className}
      >
        <SelectValue>
          {choices.find((choice) => choice.value === value)?.label ?? placeholder}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function InlineCombobox({
  id,
  label,
  value,
  groups,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  groups: ChoiceGroup[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(value: string): void;
}) {
  const selected =
    groups.flatMap((group) => group.items).find((choice) => choice.value === value) ?? null;
  return (
    <Combobox<Choice>
      items={groups}
      value={selected}
      disabled={disabled}
      itemToStringLabel={(choice) => choice.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={(choice) => choice && onChange(choice.value)}
    >
      <ComboboxTrigger id={id} aria-label={label}>
        <ComboboxValue>{selected?.label ?? "—"}</ComboboxValue>
      </ComboboxTrigger>
      <ComboboxContent align="start">
        <ComboboxInput placeholder={labels.searchChoices} aria-label={labels.searchChoices} />
        <ComboboxEmpty>{labels.noMatchingFieldOptions}</ComboboxEmpty>
        <ComboboxList>
          {(group: ChoiceGroup, index: number) => (
            <ComboboxGroup key={index} items={group.items}>
              {group.label !== undefined && <ComboboxGroupLabel>{group.label}</ComboboxGroupLabel>}
              <ComboboxCollection>
                {(choice: Choice) => (
                  <ComboboxItem key={choice.value} value={choice}>
                    {choice.label}
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const Slot = ({ children }: { children: ReactNode }) => (
  <span className="stelis-chat-trigger-slot">{children}</span>
);

function RemoveClause({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      className="stelis-chat-trigger-remove-clause"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      ×
    </button>
  );
}

function WhereValueControl({
  id,
  schema,
  botField,
  bots,
  value,
  disabled,
  labels,
  onChange,
}: {
  id: string;
  schema: BotConfigSchema | undefined;
  botField: boolean;
  bots: readonly TriggerBot[];
  value: WhereValue;
  disabled: boolean;
  labels: ChatLabels;
  onChange(value: WhereValue): void;
}) {
  if (botField && !Array.isArray(value))
    return (
      <BotPicker
        id={id}
        value={value}
        bots={bots}
        labels={labels}
        disabled={disabled}
        onChange={onChange}
      />
    );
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
      <InlineSelect
        id={id}
        label={labels.triggerFilterValue}
        value={at === -1 ? "" : String(at)}
        choices={choices.map((choice, index) => ({ value: String(index), label: String(choice) }))}
        invalid={at === -1}
        disabled={disabled}
        onChange={(index) => onChange(choices[Number(index)]!)}
      />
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

function PayloadValueControl({
  id,
  name,
  schema,
  botField,
  bots,
  value,
  invalid,
  required,
  disabled,
  labels,
  onChange,
}: {
  id: string;
  name: string;
  schema: BotConfigSchema | undefined;
  botField: boolean;
  bots: readonly TriggerBot[];
  value: unknown;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
  labels: ChatLabels;
  onChange(text: string): void;
}) {
  if (botField && (value === undefined || typeof value === "string"))
    return (
      <BotPicker
        id={id}
        value={value}
        bots={bots}
        labels={labels}
        disabled={disabled}
        onChange={onChange}
      />
    );
  const lookup = schema?.["x-stelis-options"];
  if (lookup && (value === undefined || typeof value === "string"))
    return (
      <ChatFieldOptions
        id={id}
        source={lookup}
        value={value ?? ""}
        invalid={invalid}
        disabled={disabled}
        labels={labels}
        onChange={onChange}
      />
    );
  const kind = kindOf(schema);
  if (kind === "number" || (kind !== "string" && typeof value !== "string"))
    return (
      <Input
        id={id}
        inputMode={kind === "number" ? "decimal" : undefined}
        aria-label={name}
        aria-invalid={invalid || undefined}
        placeholder={required ? undefined : labels.optionalBotSetting}
        value={scalarText(value)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  return (
    <Textarea
      id={id}
      aria-label={name}
      aria-invalid={invalid || undefined}
      placeholder={required ? undefined : labels.optionalBotSetting}
      rows={1}
      value={scalarText(value)}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function PayloadFields({
  id,
  dispatch,
  command,
  skip,
  bots,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  dispatch: Dispatch;
  command: RegistryEntry | undefined;
  skip?: readonly string[];
  bots: readonly TriggerBot[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(dispatch: Dispatch): void;
}) {
  const properties = propertiesOf(command);
  const required = command?.schema.required ?? [];
  const fields = [
    ...Object.keys(properties),
    ...Object.keys(dispatch.payload).filter((name) => !(name in properties)),
  ].filter((name) => !skip?.includes(name));
  if (fields.length === 0) return null;
  return (
    <>
      {" "}
      {labels.triggerWith}{" "}
      {joinWith(
        fields.map((name) => {
          const schema = properties[name];
          const value = dispatch.payload[name];
          return (
            <>
              <Slot>{name}</Slot> {labels.triggerIs}{" "}
              <PayloadValueControl
                id={`${id}-send-${name}`}
                name={name}
                schema={schema}
                botField={isBotField(dispatch.type, name)}
                bots={bots}
                value={value}
                invalid={required.includes(name) && blank(value)}
                required={required.includes(name)}
                disabled={disabled}
                labels={labels}
                onChange={(text) => {
                  const { [name]: _, ...rest } = dispatch.payload;
                  onChange({
                    type: dispatch.type,
                    payload:
                      text === "" ? rest : { ...rest, [name]: parseCommandField(text, schema) },
                  });
                }}
              />
            </>
          );
        }),
        labels.triggerAnd,
      )}
    </>
  );
}

function DispatchClause({
  id,
  dispatch,
  registry,
  bots,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  dispatch: Dispatch;
  registry: ChatRegistry;
  bots: readonly TriggerBot[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(dispatch: Dispatch): void;
}) {
  const command = commandFor(registry, dispatch.type);
  if (isMessageToBot(dispatch)) {
    return (
      <>
        <BotPicker
          id={`${id}-send-bot`}
          value={dispatch.payload["bot"]}
          bots={bots}
          labels={labels}
          disabled={disabled}
          onChange={(bot) => onChange({ ...dispatch, payload: { ...dispatch.payload, bot } })}
        />
        <PayloadFields
          id={id}
          dispatch={dispatch}
          command={command}
          skip={messageToBotFields}
          bots={bots}
          labels={labels}
          disabled={disabled}
          onChange={onChange}
        />
      </>
    );
  }
  const commands = registry.commands.filter(isPickableCommand);
  return (
    <>
      <InlineCombobox
        id={`${id}-command`}
        label={labels.triggerCommand}
        value={dispatch.type}
        groups={[
          {
            items: [
              ...(command ? [] : [{ value: dispatch.type, label: dispatch.type || "—" }]),
              ...commands.map((choice) => ({ value: choice.name, label: choice.name })),
            ],
          },
        ]}
        labels={labels}
        disabled={disabled}
        onChange={(type) => onChange({ type, payload: {} })}
      />
      <PayloadFields
        id={id}
        dispatch={dispatch}
        command={command}
        bots={bots}
        labels={labels}
        disabled={disabled}
        onChange={onChange}
      />
    </>
  );
}

function WhereClause({
  id,
  type,
  where,
  properties,
  unused,
  bots,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  type: string;
  where: Where;
  properties: Record<string, BotConfigSchema>;
  unused: string[];
  bots: readonly TriggerBot[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(where: Where): void;
}) {
  const entries = Object.entries(where);
  return (
    <>
      , {labels.triggerWhere}{" "}
      {joinWith(
        entries.map(([field, value], at) => {
          const rename = (to: string) =>
            onChange(
              Object.fromEntries(
                entries.map(([key, current]) => (key === field ? [to, ""] : [key, current])),
              ),
            );
          return (
            <span key={at} className="stelis-chat-trigger-clause">
              {Object.keys(properties).length > 0 ? (
                <InlineSelect
                  id={`${id}-where-${at}-field`}
                  label={labels.triggerFilterField}
                  value={field}
                  choices={[field, ...unused].map((name) => ({ value: name, label: name || "—" }))}
                  invalid={!(field in properties)}
                  disabled={disabled}
                  onChange={rename}
                />
              ) : (
                <Input
                  id={`${id}-where-${at}-field`}
                  type="text"
                  aria-label={labels.triggerFilterField}
                  aria-invalid={blank(field) || undefined}
                  value={field}
                  disabled={disabled}
                  onChange={(event) => rename(event.target.value)}
                />
              )}{" "}
              {Array.isArray(value) ? labels.triggerIsOneOf : labels.triggerIs}{" "}
              <WhereValueControl
                id={`${id}-where-${at}`}
                schema={properties[field]}
                botField={isBotField(type, field)}
                bots={bots}
                value={value}
                disabled={disabled}
                labels={labels}
                onChange={(next) => onChange({ ...where, [field]: next })}
              />
              <RemoveClause
                label={`${labels.removeTriggerFilter}: ${field}`}
                disabled={disabled}
                onClick={() => {
                  const { [field]: _, ...rest } = where;
                  onChange(rest);
                }}
              />
            </span>
          );
        }),
        labels.triggerAnd,
      )}
    </>
  );
}

function TriggerSentence({
  id,
  trigger,
  bots,
  recipient,
  registry,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  trigger: Trigger;
  bots: readonly TriggerBot[];
  recipient: string | undefined;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  onChange(trigger: Trigger): void;
}) {
  const entry = entryFor(registry, trigger.on);
  const properties = propertiesOf(entry);
  const where = trigger.on.where ?? {};
  const filterCount = Object.keys(where).length;
  const canMessage = commandFor(registry, SendChatMessage.name) !== undefined;
  const firstCommand = registry.commands.find(isPickableCommand)?.name;
  const groups = [
    { kind: "event" as const, label: labels.triggerEvents, entries: registry.events },
    { kind: "command" as const, label: labels.triggerCommands, entries: registry.commands },
  ];
  const setOn = (on: On) => onChange({ ...trigger, on });
  const setWhere = (next: Where) =>
    setOn({ ...trigger.on, where: Object.keys(next).length === 0 ? undefined : next });
  const setDispatch = (dispatch: Dispatch) => onChange({ ...trigger, dispatch });
  // Messaging a bot about what a bot said is a loop unless the sender is
  // another bot, so the preset excludes the recipient when another exists.
  const setAction = (action: string) => {
    if (action !== "message") {
      setDispatch({ type: firstCommand ?? "", payload: {} });
      return;
    }
    const bot = recipient ?? bots[0]?.id ?? "";
    const other = bots.find((candidate) => candidate.id !== bot);
    const on =
      trigger.on.type === ChatMessageSent.name && !("bot" in where) && other !== undefined
        ? { ...trigger.on, where: { ...where, bot: other.id } }
        : trigger.on;
    onChange({
      on,
      dispatch: {
        type: SendChatMessage.name,
        payload: { bot, content: defaultTriggerMessage(entry) },
      },
    });
  };
  const unused = Object.keys(properties).filter((field) => !(field in where));
  const hasAction = trigger.dispatch.type !== "";
  const canAddClause =
    !("" in where) && (Object.keys(properties).length === 0 || unused.length > 0);
  const additions: SelectChoice[] = [];
  if (!hasAction) {
    if (canAddClause)
      additions.push({
        value: "where",
        label: filterCount === 0 ? labels.triggerAddWhere : labels.triggerAddAnd,
      });
    if (canMessage) additions.push({ value: "message", label: labels.triggerAddMessage });
    if (firstCommand !== undefined)
      additions.push({ value: "dispatch", label: labels.triggerAddDispatch });
  }
  const addTo = (what: string) => {
    if (what === "where") setWhere({ ...where, "": "" });
    else setAction(what);
  };
  const isMessage = isMessageToBot(trigger.dispatch);
  return (
    <>
      {labels.triggerOn}{" "}
      <InlineCombobox
        id={`${id}-type`}
        label={labels.triggerOn}
        value={choiceValue(trigger.on)}
        groups={[
          ...(entry
            ? []
            : [{ items: [{ value: choiceValue(trigger.on), label: trigger.on.type || "—" }] }]),
          ...groups
            .filter((candidate) => candidate.entries.length > 0)
            .map((candidate) => ({
              label: candidate.label,
              items: candidate.entries.map((choice) => ({
                value: choiceValue({ kind: candidate.kind, type: choice.name }),
                label: choice.name,
              })),
            })),
        ]}
        labels={labels}
        disabled={disabled}
        onChange={(value) => {
          const [kind, ...rest] = value.split(":");
          const on: On = { kind: kind as On["kind"], type: rest.join(":") };
          const content = trigger.dispatch.payload["content"];
          const dispatch =
            isMessage && (content === "" || content === defaultTriggerMessage(entry))
              ? {
                  ...trigger.dispatch,
                  payload: {
                    ...trigger.dispatch.payload,
                    content: defaultTriggerMessage(entryFor(registry, on)),
                  },
                }
              : trigger.dispatch;
          onChange({ on, dispatch });
        }}
      />{" "}
      {trigger.on.kind === "event" ? labels.triggerKindEvent : labels.triggerKindCommand}
      {filterCount > 0 && (
        <WhereClause
          id={id}
          type={trigger.on.type}
          where={where}
          properties={properties}
          unused={unused}
          bots={bots}
          labels={labels}
          disabled={disabled}
          onChange={setWhere}
        />
      )}
      {hasAction && (
        <>
          ,{" "}
          <InlineSelect
            id={`${id}-action`}
            label={labels.triggerAction}
            value={isMessage ? "message" : "dispatch"}
            choices={[
              ...(canMessage || isMessage
                ? [{ value: "message", label: labels.triggerMessageBot }]
                : []),
              ...(firstCommand === undefined && isMessage
                ? []
                : [{ value: "dispatch", label: labels.triggerDispatch }]),
            ]}
            disabled={disabled}
            onChange={setAction}
          />{" "}
          <DispatchClause
            id={id}
            dispatch={trigger.dispatch}
            registry={registry}
            bots={bots}
            labels={labels}
            disabled={disabled}
            onChange={setDispatch}
          />
          <RemoveClause
            label={labels.removeTriggerAction}
            disabled={disabled}
            onClick={() => setDispatch(NO_DISPATCH)}
          />
        </>
      )}
      {additions.length > 0 && (
        <>
          {" "}
          <InlineSelect
            id={`${id}-add`}
            label={labels.addToTrigger}
            value=""
            choices={additions}
            placeholder="+"
            disabled={disabled}
            className="stelis-chat-trigger-add-chip"
            onChange={addTo}
          />
        </>
      )}
    </>
  );
}

function TriggerText({
  trigger,
  bots,
  labels,
}: {
  trigger: Trigger;
  bots: readonly TriggerBot[];
  labels: ChatLabels;
}) {
  const where = Object.entries(trigger.on.where ?? {});
  const isMessage = isMessageToBot(trigger.dispatch);
  const payload = Object.entries(trigger.dispatch.payload).filter(
    ([field]) => !(isMessage && messageToBotFields.includes(field)),
  );
  const text = (type: string, field: string, value: unknown) =>
    isBotField(type, field) ? (
      <BotValue value={value} bots={bots} labels={labels} />
    ) : (
      <code>{(Array.isArray(value) ? value.join(", ") : scalarText(value)) || "—"}</code>
    );
  return (
    <>
      {labels.triggerOn} <Slot>{trigger.on.type}</Slot>{" "}
      {trigger.on.kind === "event" ? labels.triggerKindEvent : labels.triggerKindCommand}
      {where.length > 0 && (
        <>
          , {labels.triggerWhere}{" "}
          {joinWith(
            where.map(([field, value]) => (
              <>
                <Slot>{field}</Slot>{" "}
                {Array.isArray(value) ? labels.triggerIsOneOf : labels.triggerIs}{" "}
                {text(trigger.on.type, field, value)}
              </>
            )),
            labels.triggerAnd,
          )}
        </>
      )}
      ,{" "}
      {isMessage ? (
        <>
          {labels.triggerMessageBot}{" "}
          <BotValue value={trigger.dispatch.payload["bot"]} bots={bots} labels={labels} />
        </>
      ) : (
        <>
          {labels.triggerDispatch} <Slot>{trigger.dispatch.type}</Slot>
        </>
      )}
      {payload.length > 0 && (
        <>
          {" "}
          {labels.triggerWith}{" "}
          {joinWith(
            payload.map(([field, value]) => (
              <>
                <Slot>{field}</Slot> {labels.triggerIs} {text(trigger.dispatch.type, field, value)}
              </>
            )),
            labels.triggerAnd,
          )}
        </>
      )}
    </>
  );
}

/**
 * The list as sentences, each editable in place. `recipient` is the bot a new
 * _send a message to_ action is addressed to; the first of `bots` otherwise.
 */
export function ChatTriggerList({
  items,
  onChange,
  bots,
  recipient,
  registry,
  labels,
  disabled,
  error,
}: {
  items: readonly EditableTrigger[];
  onChange(items: EditableTrigger[]): void;
  bots: readonly TriggerBot[];
  recipient?: string;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  error?: string;
}) {
  const id = useId();
  const [editing, setEditing] = useState<ReadonlyMap<number, "new" | "edit">>(new Map());
  // Row keys follow the trigger object through edits so field state survives removals above it.
  const keys = useRef({ map: new WeakMap<EditableTrigger, number>(), next: 0 }).current;
  const keyOf = (trigger: EditableTrigger) => {
    let key = keys.map.get(trigger);
    if (key === undefined) keys.map.set(trigger, (key = keys.next++));
    return key;
  };
  const templates = registry.triggerTemplates ?? [];
  const first: On | undefined = registry.events[0]
    ? { kind: "event", type: registry.events[0].name }
    : registry.commands[0]
      ? { kind: "command", type: registry.commands[0].name }
      : undefined;
  const setEditable = (key: number, mode: "new" | "edit" | false) =>
    setEditing((previous) => {
      if (mode === false ? !previous.has(key) : previous.has(key)) return previous;
      const next = new Map(previous);
      if (mode === false) next.delete(key);
      else next.set(key, mode);
      return next;
    });
  const replace = (index: number, next: Trigger) => {
    const key = keyOf(items[index]!);
    const replaced: EditableTrigger = { ...items[index]!, ...next };
    keys.map.set(replaced, key);
    setEditable(key, "edit");
    onChange(items.map((item, at) => (at === index ? replaced : item)));
  };
  const remove = (index: number) => onChange(items.filter((_, at) => at !== index));
  const add = (trigger: Trigger) => {
    setEditable(keyOf(trigger), "new");
    onChange([...items, trigger]);
  };
  const addButton =
    first === undefined ? null : (
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          render={<Button variant="ghost" type="button" className="stelis-chat-add-trigger" />}
        >
          <PlusIcon className="st:size-3.5" aria-hidden="true" />
          {labels.addTrigger}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={() => add({ on: { ...first }, dispatch: NO_DISPATCH })}>
            {labels.addTriggerManually}
          </DropdownMenuItem>
          {templates.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{labels.addTriggerFromTemplate}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {templates.map((template) => (
                  <DropdownMenuItem
                    key={template.name}
                    title={template.description}
                    onClick={() => add(fromTemplate(template.trigger, recipient ?? bots[0]?.id))}
                  >
                    {template.title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  return (
    <>
      {items.length === 0 ? (
        <div className="stelis-chat-triggers-empty">
          <p>{first === undefined ? labels.noTriggerTypes : labels.noTriggers}</p>
        </div>
      ) : (
        <ol className="stelis-chat-trigger-list">
          {items.map((trigger, index) => {
            const key = keyOf(trigger);
            const issue = triggerIssue(trigger, registry, labels);
            const mode = editing.get(key);
            const editable = mode !== undefined || issue !== undefined;
            return (
              <li
                key={key}
                className={`stelis-chat-trigger${editable ? " stelis-chat-trigger-editing" : ""}`}
              >
                <p className="stelis-chat-trigger-sentence">
                  {editable ? (
                    <TriggerSentence
                      id={`${id}-${index}`}
                      trigger={trigger}
                      bots={bots}
                      recipient={recipient}
                      registry={registry}
                      labels={labels}
                      disabled={disabled}
                      onChange={(next) => replace(index, next)}
                    />
                  ) : (
                    <TriggerText trigger={trigger} bots={bots} labels={labels} />
                  )}
                </p>
                {editable ? (
                  <span className="stelis-chat-trigger-actions">
                    {mode === "new" && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        className="stelis-chat-trigger-menu"
                        aria-label={labels.cancelTrigger}
                        title={labels.cancelTrigger}
                        disabled={disabled}
                        onClick={() => remove(index)}
                      >
                        <XIcon className="st:size-4" aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      type="button"
                      className="stelis-chat-trigger-menu"
                      aria-label={labels.doneEditingTrigger}
                      title={labels.doneEditingTrigger}
                      disabled={disabled || issue !== undefined}
                      onClick={() => setEditable(key, false)}
                    >
                      <CheckIcon className="st:size-4" aria-hidden="true" />
                    </Button>
                  </span>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={disabled}
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          className="stelis-chat-trigger-menu"
                          aria-label={`${labels.triggerMenu}: ${trigger.on.type}`}
                        />
                      }
                    >
                      <EllipsisVerticalIcon className="st:size-4" aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setEditable(key, "edit")}>
                        {labels.editTrigger}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => remove(index)}>
                        {labels.deleteTrigger}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {addButton}
      {error && (
        <p className="stelis-chat-config-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

// A template's blank `bot` is the recipient the list was opened for.
function fromTemplate(trigger: Trigger, recipient: string | undefined): Trigger {
  const copy = structuredClone(trigger);
  if (
    recipient !== undefined &&
    copy.dispatch.type === SendChatMessage.name &&
    copy.dispatch.payload["bot"] === ""
  )
    copy.dispatch.payload["bot"] = recipient;
  return copy;
}
