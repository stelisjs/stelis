import { Checkbox } from "./ui/checkbox.js";
import { Input } from "./ui/input.js";
import { Textarea } from "./ui/textarea.js";
import { Label } from "./ui/label.js";
import { useId, type ReactNode } from "react";
import { ChatBotSelect } from "./chat-bot-select.js";
import { ChatBotModelField } from "./chat-bot-model.js";
import { ChatDisclosure } from "./chat-disclosure.js";
import {
  ChatFieldOptionList,
  ChatFieldOptions,
  enabledSummary,
  type FieldOptionsControlLabels,
} from "./chat-field-options.js";
import type { BotConfigSchema } from "./dynamic-chat-bots.js";

export function configFieldKind(schema: BotConfigSchema) {
  if (schema.$ref || schema.anyOf || schema.oneOf) {
    return "json";
  }
  if (
    schema.enum?.every((value) =>
      ["string", "number", "boolean"].includes(typeof value),
    )
  ) {
    return "enum";
  }
  if (schema.type === "array" && schema.items?.enum) {
    return "multi";
  }
  if (
    schema.type === "array" &&
    schema.items?.type === "string" &&
    schema["x-stelis-options"]
  ) {
    return "listed";
  }
  if (schema.type === "boolean") {
    return "boolean";
  }
  if (schema.type === "number" || schema.type === "integer") {
    return "number";
  }
  if (schema.type === "string") {
    return "string";
  }
  return "json";
}

export function configDefaults(
  properties: Record<string, BotConfigSchema>,
  required: string[],
) {
  return Object.fromEntries(
    Object.entries(properties).flatMap(([name, schema]) => {
      const value = "default" in schema ? schema.default : schema.const;
      if (value !== undefined) {
        return [
          [
            name,
            configFieldKind(schema) === "json"
              ? JSON.stringify(value, null, 2)
              : structuredClone(value),
          ],
        ];
      }
      if (schema.type === "boolean" && required.includes(name)) {
        return [[name, false]];
      }
      if (
        ["multi", "listed"].includes(configFieldKind(schema)) &&
        required.includes(name)
      ) {
        return [[name, []]];
      }
      return [];
    }),
  );
}

export function configFormValues(
  properties: Record<string, BotConfigSchema>,
  required: string[],
  saved: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...configDefaults(properties, required),
    ...Object.fromEntries(
      Object.entries(saved).map(([name, value]) => [
        name,
        properties[name] && configFieldKind(properties[name]) === "json"
          ? JSON.stringify(value, null, 2)
          : value,
      ]),
    ),
  };
}

export function detailIssues(
  details: readonly { path?: unknown; message?: unknown }[],
) {
  const issues: Record<string, string> = {};
  for (const issue of details) {
    if (!Array.isArray(issue.path) || typeof issue.message !== "string") {
      continue;
    }
    const key = issue.path[0] === "config" ? issue.path[1] : issue.path[0];
    if (typeof key === "string") {
      issues[key] = issue.message;
    }
  }
  return issues;
}

export function ChatBotConfigField({
  name,
  schema,
  required,
  value,
  onChange,
  error,
  optionalLabel,
  jsonLabel,
  moreLabel,
  optionsLabels,
}: {
  name: string;
  schema: BotConfigSchema;
  required: boolean;
  value: unknown;
  onChange(value: unknown): void;
  error?: string;
  optionalLabel: string;
  jsonLabel: string;
  moreLabel: string;
  optionsLabels: FieldOptionsControlLabels;
}) {
  const id = useId();
  const describedBy =
    [schema.description ? `${id}-help` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  const common = {
    "aria-describedby": describedBy,
    "aria-invalid": Boolean(error),
  };
  const title = fieldTitle(name, schema);
  const source = schema["x-stelis-options"];
  if (configFieldKind(schema) === "listed" && source) {
    const ticked = Array.isArray(value)
      ? value.filter((entry) => typeof entry === "string")
      : [];
    return (
      <>
        <ChatDisclosure
          label={title}
          summary={enabledSummary(ticked.length, optionsLabels)}
        >
          <ChatFieldOptionList
            id={id}
            source={source}
            label={title}
            value={ticked}
            describedBy={describedBy}
            labels={optionsLabels}
            onChange={onChange}
          />
          {schema.description && (
            <p id={`${id}-help`} className="stelis-chat-config-help">
              {inlineMarkdown(schema.description)}
            </p>
          )}
        </ChatDisclosure>
        {error && (
          <p id={`${id}-error`} className="stelis-chat-config-error">
            {error}
          </p>
        )}
      </>
    );
  }
  return (
    <div className="stelis-chat-config-field">
      <Label htmlFor={id}>
        {title}
        {!required &&
          schema.default === undefined &&
          schema.const === undefined && <small>{optionalLabel}</small>}
      </Label>
      <ConfigControl
        id={id}
        title={title}
        schema={schema}
        required={required}
        value={value}
        onChange={onChange}
        jsonLabel={jsonLabel}
        moreLabel={moreLabel}
        optionsLabels={optionsLabels}
        common={common}
      />
      {schema.description && (
        <p id={`${id}-help`} className="stelis-chat-config-help">
          {inlineMarkdown(schema.description)}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="stelis-chat-config-error">
          {error}
        </p>
      )}
    </div>
  );
}

export interface ConfigFieldLabels extends FieldOptionsControlLabels {
  optionalBotSetting: string;
  botSettingJson: string;
  moreSettingOptions: string;
}

export function ChatBotConfigFields({
  properties,
  required,
  values,
  issues,
  labels,
  onChange,
}: {
  properties: Record<string, BotConfigSchema>;
  required: string[];
  values: Record<string, unknown>;
  issues: Record<string, string>;
  labels: ConfigFieldLabels;
  onChange(name: string, value: unknown): void;
}) {
  const { model, effort } = properties;
  const paired =
    model !== undefined &&
    effort !== undefined &&
    configFieldKind(model) === "enum" &&
    configFieldKind(effort) === "enum";
  const choice = (name: string, schema: BotConfigSchema) => ({
    title: fieldTitle(name, schema),
    choices: schema.enum!,
    value: values[name],
    error: issues[name],
    onChange: (value: unknown) => onChange(name, value),
  });
  return Object.entries(properties).map(([name, schema]) => {
    if (paired && name === "effort") {
      return null;
    }
    if (paired && name === "model") {
      return (
        <ChatBotModelField
          key={name}
          model={choice("model", model)}
          effort={choice("effort", effort)}
          chooseLabel={labels.chooseFieldOption}
        />
      );
    }
    return (
      <ChatBotConfigField
        key={name}
        name={name}
        schema={schema}
        required={required.includes(name)}
        value={values[name]}
        onChange={(value) => onChange(name, value)}
        error={issues[name]}
        optionalLabel={labels.optionalBotSetting}
        jsonLabel={labels.botSettingJson}
        moreLabel={labels.moreSettingOptions}
        optionsLabels={labels}
      />
    );
  });
}

function fieldTitle(name: string, schema: BotConfigSchema): string {
  return (
    schema.title ??
    name.charAt(0).toUpperCase() +
      name
        .slice(1)
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
  );
}

function ConfigControl({
  id,
  title,
  schema,
  required,
  value,
  onChange,
  jsonLabel,
  moreLabel,
  optionsLabels,
  common,
}: {
  id: string;
  title: string;
  schema: BotConfigSchema;
  required: boolean;
  value: unknown;
  onChange(value: unknown): void;
  jsonLabel: string;
  moreLabel: string;
  optionsLabels: FieldOptionsControlLabels;
  common: { "aria-describedby": string | undefined; "aria-invalid": boolean };
}) {
  const kind = configFieldKind(schema);
  const source = schema["x-stelis-options"];
  if (kind === "string" && source) {
    return (
      <ChatFieldOptions
        id={id}
        source={source}
        label={title}
        value={typeof value === "string" ? value : ""}
        required={required}
        invalid={common["aria-invalid"]}
        describedBy={common["aria-describedby"]}
        labels={optionsLabels}
        onChange={onChange}
      />
    );
  }
  if (kind === "enum") {
    return (
      <ChatBotSelect
        id={id}
        choices={schema.enum!}
        value={value}
        onChange={onChange}
        required={required}
        {...common}
      />
    );
  }
  if (kind === "multi") {
    return (
      <ChatBotSelect
        id={id}
        choices={schema.items!.enum!}
        value={value}
        onChange={onChange}
        required={required}
        multiple
        moreLabel={moreLabel}
        {...common}
      />
    );
  }
  if (kind === "boolean") {
    return (
      <Checkbox
        id={id}
        className="stelis-chat-config-toggle"
        checked={value === true}
        onCheckedChange={(checked) => onChange(checked === true)}
        {...common}
      />
    );
  }
  if (kind === "json") {
    return (
      <>
        <Textarea
          id={id}
          className="stelis-chat-config-json"
          value={typeof value === "string" ? value : ""}
          required={required}
          rows={4}
          placeholder={jsonLabel}
          onChange={(event) => onChange(event.target.value)}
          {...common}
        />
        <small>{jsonLabel}</small>
      </>
    );
  }
  if (kind === "string" && schema.format === "multiline") {
    return (
      <Textarea
        id={id}
        className="stelis-chat-config-multiline"
        value={typeof value === "string" ? value : ""}
        required={required}
        rows={12}
        onChange={(event) => onChange(event.target.value)}
        {...common}
      />
    );
  }
  const secret = schema.writeOnly || schema.format === "password";
  const numeric = kind === "number";
  let type = secret ? "password" : "text";
  if (numeric) {
    type = "number";
  }
  return (
    <Input
      id={id}
      type={type}
      autoComplete={secret ? "new-password" : undefined}
      value={
        typeof value === "string" || typeof value === "number" ? value : ""
      }
      required={required}
      minLength={schema.minLength}
      maxLength={schema.maxLength}
      min={schema.minimum}
      max={schema.maximum}
      step={schema.type === "integer" ? 1 : "any"}
      onChange={(event) => onChange(inputValue(event.target, numeric))}
      {...common}
    />
  );
}

function inputValue(input: HTMLInputElement, numeric: boolean): unknown {
  if (!numeric) {
    return input.value;
  }
  return input.value === "" ? undefined : input.valueAsNumber;
}

export function inlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`/g,
  )) {
    parts.push(text.slice(offset, match.index));
    parts.push(
      match[3] === undefined ? (
        <a
          key={match.index}
          href={match[2]}
          target="_blank"
          rel="noopener noreferrer"
        >
          {match[1]}
        </a>
      ) : (
        <code key={match.index}>{match[3]}</code>
      ),
    );
    offset = match.index + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
}

export function parseConfigFields(
  properties: Record<string, BotConfigSchema>,
  required: string[],
  values: Record<string, unknown>,
  jsonError: string,
) {
  const config: Record<string, unknown> = {};
  const issues: Record<string, string> = {};
  for (const [key, schema] of Object.entries(properties)) {
    const value = values[key];
    if (value === undefined) {
      continue;
    }
    if (configFieldKind(schema) === "json") {
      if (value === "" && !required.includes(key)) {
        continue;
      }
      try {
        config[key] = JSON.parse(String(value));
      } catch {
        issues[key] = jsonError;
      }
    } else {
      config[key] = value;
    }
  }
  return { config, issues };
}
