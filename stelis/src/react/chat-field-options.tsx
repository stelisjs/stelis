import { useEffect, useState } from "react";
import type {
  FieldOption,
  FieldOptionsSource,
} from "../core/plugins/services/plugin-options.js";
import { ReadPluginOptions } from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";
import type { StelisClient } from "./client.js";
import { Button } from "./ui/button.js";
import { Checkbox } from "./ui/checkbox.js";
import { Label } from "./ui/label.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select.js";

export const fieldOptionsLabels = {
  chooseFieldOption: "Choose…",
  noFieldOption: "None",
  noFieldOptions: "No available choices.",
  retryFieldOptions: "Refresh",
  enabledCount: "{count} enabled",
  noneEnabled: "None",
};
export type FieldOptionsLabels = {
  [Key in keyof typeof fieldOptionsLabels]: string;
};
export type FieldOptionsControlLabels = FieldOptionsLabels & {
  loading: string;
};

export function enabledSummary(
  count: number,
  labels: Pick<FieldOptionsLabels, "enabledCount" | "noneEnabled">,
) {
  return count === 0
    ? labels.noneEnabled
    : labels.enabledCount.replace("{count}", String(count));
}

type Lookup = { options?: FieldOption[]; error?: string };

const cache = new WeakMap<StelisClient, Map<string, Promise<FieldOption[]>>>();

function fetchOptions(
  client: StelisClient,
  plugin: string | undefined,
  source: string,
  refresh: boolean,
) {
  let byKey = cache.get(client);
  if (!byKey) {
    cache.set(client, (byKey = new Map()));
  }
  const key = JSON.stringify([plugin, source]);
  let pending = byKey.get(key);
  if (!pending || refresh) {
    pending = ask<{ options: FieldOption[] }>(
      client,
      ReadPluginOptions.create({ plugin, source }),
    ).then(({ options }) => options);
    const entry = pending;
    byKey.set(key, entry);
    entry.catch(() => byKey.get(key) === entry && byKey.delete(key));
  }
  return pending;
}

function useOptions(
  { plugin, source }: FieldOptionsSource,
  revision: number,
  fresh = false,
) {
  const client = useStelisClient();
  const [lookup, setLookup] = useState<Lookup>({});
  const [request, setRequest] = useState({ client, plugin, source, revision });
  if (
    request.client !== client ||
    request.plugin !== plugin ||
    request.source !== source ||
    request.revision !== revision
  ) {
    setRequest({ client, plugin, source, revision });
    setLookup({});
  }
  useEffect(() => {
    let current = true;
    void fetchOptions(client, plugin, source, fresh || revision > 0)
      .then((options) => current && setLookup({ options }))
      .catch((error) => current && setLookup({ error: reason(error) }));
    return () => {
      current = false;
    };
  }, [client, plugin, source, revision, fresh]);
  return lookup;
}

function optionsStatus(
  options: FieldOption[] | undefined,
  labels: FieldOptionsControlLabels,
) {
  if (!options) {
    return labels.loading;
  }
  return options.length ? "" : labels.noFieldOptions;
}

export function ChatFieldOptions({
  id,
  source,
  label = source.label,
  value,
  required,
  disabled,
  invalid,
  describedBy,
  labels,
  onChange,
}: {
  id: string;
  source: FieldOptionsSource;
  label?: string;
  value: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  labels: FieldOptionsControlLabels;
  onChange(value: string): void;
}) {
  const [revision, setRevision] = useState(0);
  const { options, error } = useOptions(source, revision);
  const selected = options?.find((option) => option.value === value);
  const status = error ?? optionsStatus(options, labels);
  return (
    <Select
      value={value || null}
      required={required}
      disabled={disabled}
      onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="st:w-full st:min-w-0"
      >
        <SelectValue className="st:truncate">
          {selected?.label ?? (value || labels.chooseFieldOption)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" className="st:max-h-64">
        {status && (
          <p
            role={error ? "alert" : "status"}
            className={
              error
                ? "stelis-chat-config-error st:p-2"
                : "st:p-2 st:text-sm st:text-muted-foreground"
            }
          >
            {status}
          </p>
        )}
        {!required && (
          <SelectItem value={null}>{labels.noFieldOption}</SelectItem>
        )}
        {options?.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
        {value && !selected && <SelectItem value={value}>{value}</SelectItem>}
        <div className="st:mt-1 st:flex st:justify-end st:border-t st:pt-1">
          <Button
            type="button"
            variant="ghost"
            className="st:h-7 st:px-2 st:text-xs"
            disabled={!options && !error}
            onClick={() => setRevision((current) => current + 1)}
          >
            {labels.retryFieldOptions}
          </Button>
        </div>
      </SelectContent>
    </Select>
  );
}

export function ChatFieldOptionList({
  id,
  source,
  label = source.label,
  value,
  describedBy,
  labels,
  onChange,
}: {
  id: string;
  source: FieldOptionsSource;
  label?: string;
  value: readonly string[];
  describedBy?: string;
  labels: FieldOptionsControlLabels;
  onChange(value: string[]): void;
}) {
  const [revision, setRevision] = useState(0);
  const { options, error } = useOptions(source, revision, true);
  const listed = options ?? [];
  const unlisted = value
    .filter((ticked) => !listed.some((option) => option.value === ticked))
    .map((ticked): FieldOption => ({ value: ticked, label: ticked }));
  const rows = options || error ? [...listed, ...unlisted] : [];
  const status = error ?? optionsStatus(options, labels);
  return (
    <div
      id={id}
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      className="stelis-chat-option-group"
    >
      {status && (
        <p
          role={error ? "alert" : "status"}
          className={error ? "stelis-chat-config-error" : undefined}
        >
          {status}
          {options || error ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRevision((current) => current + 1)}
            >
              {labels.retryFieldOptions}
            </Button>
          ) : null}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="stelis-chat-option-list">
          {rows.map((option) => (
            <li key={option.value}>
              <Label>
                <Checkbox
                  checked={value.includes(option.value)}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked
                        ? [...value, option.value]
                        : value.filter((ticked) => ticked !== option.value),
                    )
                  }
                />
                <span>
                  <strong>{option.label}</strong>
                  {option.description && <small>{option.description}</small>}
                </span>
              </Label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
