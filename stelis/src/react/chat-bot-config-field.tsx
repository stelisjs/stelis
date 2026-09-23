import { useId, type ReactNode } from "react";
import { ChatBotSelect } from "./chat-bot-select.js";
import type { BotConfigSchema } from "./dynamic-chat-bots.js";

export function configFieldKind(schema: BotConfigSchema) {
  if (schema.$ref || schema.anyOf || schema.oneOf) return "json";
  if (schema.enum?.every((value) => ["string", "number", "boolean"].includes(typeof value)))
    return "enum";
  if (schema.type === "array" && schema.items?.enum) return "multi";
  if (schema.type === "boolean") return "boolean";
  if (schema.type === "number" || schema.type === "integer") return "number";
  if (schema.type === "string") return "string";
  return "json";
}

export function configDefaults(properties: Record<string, BotConfigSchema>, required: string[]) {
  return Object.fromEntries(
    Object.entries(properties).flatMap(([name, schema]) => {
      const value = "default" in schema ? schema.default : schema.const;
      if (value !== undefined)
        return [
          [
            name,
            configFieldKind(schema) === "json"
              ? JSON.stringify(value, null, 2)
              : structuredClone(value),
          ],
        ];
      if (schema.type === "boolean" && required.includes(name)) return [[name, false]];
      if (configFieldKind(schema) === "multi" && required.includes(name)) return [[name, []]];
      return [];
    }),
  );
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
}: {
  name: string;
  schema: BotConfigSchema;
  required: boolean;
  value: unknown;
  onChange(value: unknown): void;
  error?: string;
  optionalLabel: string;
  jsonLabel: string;
}) {
  const id = useId();
  const title =
    schema.title ??
    name.charAt(0).toUpperCase() +
      name
        .slice(1)
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase();
  const kind = configFieldKind(schema);
  const describedBy =
    [schema.description ? `${id}-help` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  const common = { "aria-describedby": describedBy, "aria-invalid": Boolean(error) };
  const heading = (
    <>
      {title}
      {!required && name !== "model" && name !== "allowedTools" && <small>{optionalLabel}</small>}
    </>
  );
  let control;
  if (kind === "enum") {
    control = (
      <>
        <label htmlFor={id}>{heading}</label>
        <ChatBotSelect
          id={id}
          choices={schema.enum!}
          value={value}
          onChange={onChange}
          required={required}
          {...common}
        />
      </>
    );
  } else if (kind === "multi") {
    const choices = schema.items!.enum!;
    control = (
      <>
        <span id={`${id}-label`} className="stelis-chat-config-label">
          {heading}
        </span>
        <div
          className="stelis-chat-config-options"
          role="group"
          aria-labelledby={`${id}-label`}
          {...common}
        >
          {choices.map((choice, index) => (
            <label key={index}>
              <input
                type="checkbox"
                name={id}
                checked={Array.isArray(value) && value.includes(choice)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...(Array.isArray(value) ? value : []), choice]
                      : (Array.isArray(value) ? value : []).filter((item) => item !== choice),
                  )
                }
              />
              <span>{String(choice)}</span>
            </label>
          ))}
        </div>
      </>
    );
  } else if (kind === "boolean") {
    control = (
      <>
        <label htmlFor={id}>{heading}</label>
        <input
          id={id}
          className="stelis-chat-config-toggle"
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
          {...common}
        />
      </>
    );
  } else {
    control = (
      <>
        <label htmlFor={id}>{heading}</label>
        {kind === "json" ? (
          <>
            <textarea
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
        ) : (
          <input
            id={id}
            type={
              kind === "number"
                ? "number"
                : schema.writeOnly || schema.format === "password"
                  ? "password"
                  : "text"
            }
            autoComplete={
              schema.writeOnly || schema.format === "password" ? "new-password" : undefined
            }
            value={typeof value === "string" || typeof value === "number" ? value : ""}
            required={required}
            minLength={schema.minLength}
            maxLength={schema.maxLength}
            min={schema.minimum}
            max={schema.maximum}
            step={schema.type === "integer" ? 1 : "any"}
            onChange={(event) =>
              onChange(
                kind === "number"
                  ? event.target.value === ""
                    ? undefined
                    : event.target.valueAsNumber
                  : event.target.value,
              )
            }
            {...common}
          />
        )}
      </>
    );
  }
  return (
    <div className="stelis-chat-config-field">
      {control}
      {schema.description && (
        <p id={`${id}-help`} className="stelis-chat-config-help">
          {descriptionLinks(schema.description)}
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

// Support inline HTTP(S) links without interpreting HTML or other URL schemes.
function descriptionLinks(description: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of description.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
    parts.push(description.slice(offset, match.index));
    parts.push(
      <a key={match.index} href={match[2]} target="_blank" rel="noopener noreferrer">
        {match[1]}
      </a>,
    );
    offset = match.index + match[0].length;
  }
  parts.push(description.slice(offset));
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
    if (value === undefined) continue;
    if (configFieldKind(schema) === "json") {
      if (value === "" && !required.includes(key)) continue;
      try {
        config[key] = JSON.parse(String(value));
      } catch {
        issues[key] = jsonError;
      }
    } else config[key] = value;
  }
  return { config, issues };
}
