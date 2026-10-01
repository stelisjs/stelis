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
import type { BotTrigger } from "../stelisEvents.js";
import type { ChatLabels } from "./chat.js";
import type { BotConfigSchema, ChatRegistry, RegistryEntry } from "./dynamic-chat-bots.js";
import { defaultBotAvatar, type BotAvatarId } from "../bots/bot-avatars.js";
import { CHAT_BOT_AVATARS } from "./chat-bot-avatars.js";
import { configFieldKind } from "./chat-bot-config-field.js";

type Where = NonNullable<BotTrigger["where"]>;
type WhereValue = Where[string];
type Send = NonNullable<BotTrigger["send"]>;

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

const commandFor = (registry: ChatRegistry, send: Send) =>
  entryFor(registry, { kind: "command", type: send.type });

const invalidFilter = (trigger: BotTrigger) =>
  Object.entries(trigger.where ?? {}).some(([field, value]) => blank(field) || blank(value));

const invalidCommand = (trigger: BotTrigger, registry: ChatRegistry) => {
  const { send } = trigger;
  if (!send) return false;
  return (commandFor(registry, send)?.schema.required ?? []).some((field) =>
    blank(send.payload[field]),
  );
};

export function triggerIssue(
  trigger: BotTrigger,
  registry: ChatRegistry,
  labels: ChatLabels,
): string | undefined {
  const incomplete = trigger.send ? blank(trigger.send.type) : blank(trigger.message);
  if (blank(trigger.type) || incomplete) return labels.invalidTrigger;
  if (invalidFilter(trigger)) return labels.invalidTriggerFilter;
  if (invalidCommand(trigger, registry)) return labels.invalidTriggerCommand;
  return undefined;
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

export interface TriggerItem {
  botId: string;
  trigger: BotTrigger;
}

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

function aroundNode(label: string, node: ReactNode): ReactNode {
  return label.split("{bot}").map((part, index) => (
    <Fragment key={index}>
      {index > 0 && node}
      {part}
    </Fragment>
  ));
}

const withBot = (label: string, bot: TriggerBot, labels: ChatLabels) =>
  aroundNode(label, <BotMention bot={bot} labels={labels} />);

const aroundBot = (label: string) => {
  const [before = "", after = ""] = label.split("{bot}");
  return { before: before.trimEnd(), after: after.trimStart() };
};

const trailing = (label: string) => {
  const { after } = aroundBot(label);
  return after && ` ${after}`;
};

function BotSlot({
  id,
  bot,
  bots,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  bot: TriggerBot;
  bots: readonly TriggerBot[];
  labels: ChatLabels;
  disabled: boolean;
  onChange(bot: string): void;
}) {
  if (bots.length < 2) return <BotMention bot={bot} labels={labels} />;
  return (
    <InlineSelect
      id={id}
      label={labels.triggerBot}
      value={bot.id}
      choices={bots.map((choice) => ({
        value: choice.id,
        label: <BotMention bot={choice} labels={labels} />,
      }))}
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
  value: unknown;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
  labels: ChatLabels;
  onChange(text: string): void;
}) {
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
  return (
    <Input
      id={id}
      type="text"
      aria-label={name}
      aria-invalid={invalid || undefined}
      placeholder={required ? undefined : labels.optionalBotSetting}
      value={scalarText(value)}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function SendClause({
  id,
  send,
  bot,
  registry,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  send: Send;
  bot?: ReactNode;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  onChange(send: Send): void;
}) {
  const command = commandFor(registry, send);
  const properties = propertiesOf(command);
  const required = command?.schema.required ?? [];
  const fields = [
    ...Object.keys(properties),
    ...Object.keys(send.payload).filter((name) => !(name in properties)),
  ];
  return (
    <>
      <InlineCombobox
        id={`${id}-command`}
        label={labels.triggerCommand}
        value={send.type}
        groups={[
          {
            items: [
              ...(command ? [] : [{ value: send.type, label: send.type || "—" }]),
              ...registry.commands.map((choice) => ({ value: choice.name, label: choice.name })),
            ],
          },
        ]}
        labels={labels}
        disabled={disabled}
        onChange={(type) => onChange({ type, payload: {} })}
      />
      {bot && <> {aroundNode(labels.triggerDispatchAs, bot)}</>}
      {fields.length > 0 && (
        <>
          {" "}
          {labels.triggerWith}{" "}
          {joinWith(
            fields.map((name) => {
              const schema = properties[name];
              const value = send.payload[name];
              return (
                <>
                  <Slot>{name}</Slot> {labels.triggerIs}{" "}
                  <PayloadValueControl
                    id={`${id}-send-${name}`}
                    name={name}
                    schema={schema}
                    value={value}
                    invalid={required.includes(name) && blank(value)}
                    required={required.includes(name)}
                    disabled={disabled}
                    labels={labels}
                    onChange={(text) => {
                      const { [name]: _, ...rest } = send.payload;
                      onChange({
                        type: send.type,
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
      )}
    </>
  );
}

function WhereClause({
  id,
  where,
  properties,
  unused,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  where: Where;
  properties: Record<string, BotConfigSchema>;
  unused: string[];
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
  bot,
  bots,
  tagged,
  registry,
  labels,
  disabled,
  onChange,
  onRetag,
}: {
  id: string;
  trigger: BotTrigger;
  bot: TriggerBot;
  bots: readonly TriggerBot[];
  tagged: boolean;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  onChange(trigger: BotTrigger): void;
  onRetag(bot: string): void;
}) {
  const entry = entryFor(registry, trigger);
  const slot = (key: string) => (
    <BotSlot
      id={`${id}-${key}`}
      bot={bot}
      bots={bots}
      labels={labels}
      disabled={disabled}
      onChange={onRetag}
    />
  );
  const properties = propertiesOf(entry);
  const where = trigger.where ?? {};
  const filterCount = Object.keys(where).length;
  const firstCommand = registry.commands[0]?.name;
  const groups = [
    { kind: "event" as const, label: labels.triggerEvents, entries: registry.events },
    { kind: "command" as const, label: labels.triggerCommands, entries: registry.commands },
  ];
  const update = (patch: Partial<BotTrigger>) => onChange({ ...trigger, ...patch });
  const setWhere = (next: Where) =>
    update({ where: Object.keys(next).length === 0 ? undefined : next });
  const setAction = (action: string) =>
    update(
      action === "send"
        ? { message: undefined, send: { type: firstCommand ?? "", payload: {} } }
        : { send: undefined, message: defaultTriggerMessage(entry) },
    );
  const unused = Object.keys(properties).filter((field) => !(field in where));
  const hasAction = trigger.send !== undefined || trigger.message !== undefined;
  const canAddClause =
    !("" in where) && (Object.keys(properties).length === 0 || unused.length > 0);
  const additions: SelectChoice[] = [];
  if (!hasAction) {
    if (canAddClause)
      additions.push({
        value: "where",
        label: filterCount === 0 ? labels.triggerAddWhere : labels.triggerAddAnd,
      });
    additions.push({ value: "message", label: labels.triggerAddMessage });
    if (firstCommand !== undefined)
      additions.push({ value: "send", label: labels.triggerAddDispatch });
    if (trigger.from === undefined && filterCount === 0)
      additions.push({ value: "from", label: labels.triggerAddFiredBy });
  }
  const addTo = (what: string) => {
    if (what === "where") setWhere({ ...where, "": "" });
    else if (what === "from") update({ from: "others" });
    else setAction(what);
  };
  return (
    <>
      {labels.triggerOn}{" "}
      <InlineCombobox
        id={`${id}-type`}
        label={labels.triggerOn}
        value={choiceValue(trigger)}
        groups={[
          ...(entry
            ? []
            : [{ items: [{ value: choiceValue(trigger), label: trigger.type || "—" }] }]),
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
          const next = { kind: kind as BotTrigger["kind"], type: rest.join(":") };
          const patch: Partial<BotTrigger> = { ...next, where: undefined };
          if (trigger.message === "" || trigger.message === defaultTriggerMessage(entry))
            patch.message = defaultTriggerMessage(entryFor(registry, next));
          update(patch);
        }}
      />{" "}
      {trigger.kind === "event" ? labels.triggerKindEvent : labels.triggerKindCommand}
      {trigger.from !== undefined && (
        <span className="stelis-chat-trigger-clause">
          {" "}
          <InlineSelect
            id={`${id}-from`}
            label={labels.triggerFrom}
            value={trigger.from}
            choices={[
              { value: "others", label: aroundBot(labels.triggerFiredByOthers).before },
              { value: "self", label: aroundBot(labels.triggerFiredBySelf).before },
            ]}
            disabled={disabled}
            onChange={(from) => update({ from: from === "self" ? "self" : "others" })}
          />{" "}
          {slot("from-bot")}
          {trailing(
            trigger.from === "self" ? labels.triggerFiredBySelf : labels.triggerFiredByOthers,
          )}
          <RemoveClause
            label={labels.removeTriggerFrom}
            disabled={disabled}
            onClick={() => update({ from: undefined })}
          />
        </span>
      )}
      {filterCount > 0 && (
        <WhereClause
          id={id}
          where={where}
          properties={properties}
          unused={unused}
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
            value={trigger.send ? "send" : "message"}
            choices={[
              { value: "message", label: aroundBot(labels.triggerMessageBot).before },
              ...(firstCommand === undefined && !trigger.send
                ? []
                : [{ value: "send", label: labels.triggerDispatch }]),
            ]}
            disabled={disabled}
            onChange={setAction}
          />{" "}
          {trigger.send ? (
            <SendClause
              id={id}
              send={trigger.send}
              bot={tagged ? slot("send-bot") : undefined}
              registry={registry}
              labels={labels}
              disabled={disabled}
              onChange={(send) => update({ send })}
            />
          ) : (
            <>
              {slot("message-bot")}
              {trailing(labels.triggerMessageBot)}{" "}
              <Textarea
                id={`${id}-message`}
                aria-label={labels.triggerMessage}
                aria-invalid={blank(trigger.message) || undefined}
                rows={1}
                value={trigger.message ?? ""}
                disabled={disabled}
                onChange={(event) => update({ message: event.target.value })}
              />
            </>
          )}
          <RemoveClause
            label={labels.removeTriggerAction}
            disabled={disabled}
            onClick={() => update({ message: undefined, send: undefined })}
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
  bot,
  tagged,
  labels,
}: {
  trigger: BotTrigger;
  bot: TriggerBot;
  tagged: boolean;
  labels: ChatLabels;
}) {
  const where = Object.entries(trigger.where ?? {});
  const payload = Object.entries(trigger.send?.payload ?? {});
  const text = (value: unknown) => (Array.isArray(value) ? value.join(", ") : scalarText(value));
  return (
    <>
      {labels.triggerOn} <Slot>{trigger.type}</Slot>{" "}
      {trigger.kind === "event" ? labels.triggerKindEvent : labels.triggerKindCommand}
      {trigger.from === "self" && <> {withBot(labels.triggerFiredBySelf, bot, labels)}</>}
      {trigger.from === "others" && <> {withBot(labels.triggerFiredByOthers, bot, labels)}</>}
      {where.length > 0 && (
        <>
          , {labels.triggerWhere}{" "}
          {joinWith(
            where.map(([field, value]) => (
              <>
                <Slot>{field}</Slot>{" "}
                {Array.isArray(value) ? labels.triggerIsOneOf : labels.triggerIs}{" "}
                <code>{text(value) || "—"}</code>
              </>
            )),
            labels.triggerAnd,
          )}
        </>
      )}
      ,{" "}
      {trigger.send ? (
        <>
          {labels.triggerDispatch} <Slot>{trigger.send.type}</Slot>
          {tagged && <> {withBot(labels.triggerDispatchAs, bot, labels)}</>}
          {payload.length > 0 && (
            <>
              {" "}
              {labels.triggerWith}{" "}
              {joinWith(
                payload.map(([field, value]) => (
                  <>
                    <Slot>{field}</Slot> {labels.triggerIs} <code>{text(value)}</code>
                  </>
                )),
                labels.triggerAnd,
              )}
            </>
          )}
        </>
      ) : (
        <>
          {withBot(labels.triggerMessageBot, bot, labels)} <code>{trigger.message}</code>
        </>
      )}
    </>
  );
}

export function ChatBotTriggers({
  triggers,
  onChange,
  bot,
  registry,
  labels,
  disabled,
  error,
}: {
  triggers: readonly BotTrigger[];
  onChange(triggers: BotTrigger[]): void;
  bot: TriggerBot;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  error?: string;
}) {
  return (
    <section className="stelis-chat-triggers" aria-label={labels.triggers}>
      <header>
        <h3>{labels.triggers}</h3>
      </header>
      <ChatTriggerList
        items={triggers.map((trigger) => ({ botId: bot.id, trigger }))}
        onChange={(items) => onChange(items.map((item) => item.trigger))}
        bots={[bot]}
        registry={registry}
        labels={labels}
        disabled={disabled}
        error={error}
      />
    </section>
  );
}

/** With `tagged`, dispatch sentences also name the bot they send as; new rows take the first of `bots`. */
export function ChatTriggerList({
  items,
  onChange,
  bots,
  tagged = false,
  registry,
  labels,
  disabled,
  error,
}: {
  items: readonly TriggerItem[];
  onChange(items: TriggerItem[]): void;
  bots: readonly TriggerBot[];
  tagged?: boolean;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  error?: string;
}) {
  const id = useId();
  const [editing, setEditing] = useState<ReadonlyMap<number, "new" | "edit">>(new Map());
  // Row keys follow the trigger object through edits so field state survives removals above it.
  const keys = useRef({ map: new WeakMap<BotTrigger, number>(), next: 0 }).current;
  const keyOf = (trigger: BotTrigger) => {
    let key = keys.map.get(trigger);
    if (key === undefined) keys.map.set(trigger, (key = keys.next++));
    return key;
  };
  const templates = registry.triggerTemplates ?? [];
  const first = registry.events[0]
    ? { kind: "event" as const, type: registry.events[0].name }
    : registry.commands[0]
      ? { kind: "command" as const, type: registry.commands[0].name }
      : undefined;
  const setEditable = (key: number, mode: "new" | "edit" | false) =>
    setEditing((previous) => {
      if (mode === false ? !previous.has(key) : previous.has(key)) return previous;
      const next = new Map(previous);
      if (mode === false) next.delete(key);
      else next.set(key, mode);
      return next;
    });
  const replace = (index: number, patch: Partial<TriggerItem>) => {
    const key = keyOf(items[index]!.trigger);
    if (patch.trigger) keys.map.set(patch.trigger, key);
    setEditable(key, "edit");
    onChange(items.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  };
  const remove = (index: number) => onChange(items.filter((_, at) => at !== index));
  const add = (trigger: BotTrigger) => {
    setEditable(keyOf(trigger), "new");
    onChange([...items, { botId: bots[0]!.id, trigger }]);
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
          <DropdownMenuItem onClick={() => add({ ...first })}>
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
                    onClick={() => add(structuredClone(template.trigger))}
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
          {items.map(({ botId, trigger }, index) => {
            const key = keyOf(trigger);
            const bot = bots.find((candidate) => candidate.id === botId) ?? {
              id: botId,
              name: botId,
              avatar: defaultBotAvatar(botId),
            };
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
                      bot={bot}
                      bots={bots}
                      tagged={tagged}
                      registry={registry}
                      labels={labels}
                      disabled={disabled}
                      onChange={(next) => replace(index, { trigger: next })}
                      onRetag={(next) => replace(index, { botId: next })}
                    />
                  ) : (
                    <TriggerText trigger={trigger} bot={bot} tagged={tagged} labels={labels} />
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
                          aria-label={`${labels.triggerMenu}: ${trigger.type}`}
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
