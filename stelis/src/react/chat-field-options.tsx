import { useEffect, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { ChevronDownIcon } from "lucide-react";
import type { FieldOption, FieldOptionsSource } from "../core/plugins/plugin-options.js";
import { requestJson } from "../client/http.js";
import { reason } from "../shared/reason.js";
import { useStelisClient } from "./provider.js";
import type { StelisClient } from "./client.js";
import { useChatPortal } from "./chat-portal.js";
import { Input } from "./ui/input.js";
import { Button } from "./ui/button.js";

export const fieldOptionsLabels = {
  chooseFieldOption: "Search, or type an ID…",
  noFieldOptions: "No available choices.",
  noMatchingFieldOptions: "No matching choices.",
  retryFieldOptions: "Refresh",
  fieldOptionsHint: "A typed ID is kept as written.",
};
export type FieldOptionsLabels = { [Key in keyof typeof fieldOptionsLabels]: string };
export type FieldOptionsControlLabels = FieldOptionsLabels & { loading: string };

type Lookup = { options?: FieldOption[]; error?: string };

const cache = new WeakMap<StelisClient, Map<string, Promise<FieldOption[]>>>();

function fetchOptions(client: StelisClient, path: string, refresh: boolean) {
  let byPath = cache.get(client);
  if (!byPath) {
    cache.set(client, (byPath = new Map()));
  }
  let pending = byPath.get(path);
  if (!pending || refresh) {
    pending = requestJson<{ options: FieldOption[] }>(client.url, path).then(
      ({ options }) => options,
    );
    const entry = pending;
    byPath.set(path, entry);
    entry.catch(() => byPath.get(path) === entry && byPath.delete(path));
  }
  return pending;
}

function useOptions(source: FieldOptionsSource, revision: number) {
  const client = useStelisClient();
  const path = `/api/plugins/${encodeURIComponent(source.plugin)}/options/${encodeURIComponent(source.source)}`;
  const [lookup, setLookup] = useState<Lookup>({});
  const [request, setRequest] = useState({ client, path, revision });
  if (request.client !== client || request.path !== path || request.revision !== revision) {
    setRequest({ client, path, revision });
    setLookup({});
  }
  useEffect(() => {
    let current = true;
    void fetchOptions(client, path, revision > 0)
      .then((options) => current && setLookup({ options }))
      .catch((error) => current && setLookup({ error: reason(error) }));
    return () => {
      current = false;
    };
  }, [client, path, revision]);
  return lookup;
}

export function ChatFieldOptions({
  id,
  source,
  label = source.label,
  value,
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
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  labels: FieldOptionsControlLabels;
  onChange(value: string): void;
}) {
  const portal = useChatPortal();
  const [revision, setRevision] = useState(0);
  const { options, error } = useOptions(source, revision);
  const loading = !options && !error;
  const selected = options?.find((option) => option.value === value) ?? null;
  return (
    <Combobox.Root
      items={options ?? []}
      value={selected}
      inputValue={selected?.label ?? value}
      disabled={disabled}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(item) => item.label}
      onValueChange={(item) => item && onChange(item.value)}
      onInputValueChange={(text, details) => details.reason === "input-change" && onChange(text)}
    >
      <div className="stelis-chat-field-options">
        <Combobox.Input
          id={id}
          aria-label={label}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          placeholder={labels.chooseFieldOption}
          render={<Input className="st:pr-9" />}
        />
        <Combobox.Trigger
          aria-label={label}
          className="st:absolute st:right-2 st:top-2 st:text-muted-foreground"
        >
          <ChevronDownIcon className="st:size-5" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal container={portal}>
        <Combobox.Positioner sideOffset={4} className="st:z-50">
          <Combobox.Popup className="st:w-(--anchor-width) st:max-h-64 st:overflow-auto st:rounded-md st:border st:bg-popover st:p-1 st:text-popover-foreground st:shadow-md">
            {error ? (
              <p role="alert" className="stelis-chat-config-error st:p-2">
                {error}
              </p>
            ) : (
              <Combobox.Empty className="st:p-2 st:text-sm st:text-muted-foreground">
                {loading
                  ? labels.loading
                  : options?.length === 0
                    ? labels.noFieldOptions
                    : labels.noMatchingFieldOptions}
              </Combobox.Empty>
            )}
            <Combobox.List>
              {(option: FieldOption) => (
                <Combobox.Item
                  key={option.value}
                  value={option}
                  className="st:cursor-default st:rounded-sm st:px-2 st:py-1.5 st:text-sm st:outline-hidden st:data-[highlighted]:bg-accent st:data-[highlighted]:text-accent-foreground"
                >
                  {option.label}
                </Combobox.Item>
              )}
            </Combobox.List>
            <div className="st:mt-1 st:flex st:items-center st:justify-between st:gap-2 st:border-t st:px-2 st:pt-1 st:text-xs st:text-muted-foreground">
              <span>{labels.fieldOptionsHint}</span>
              <Button
                type="button"
                variant="ghost"
                className="st:h-7 st:shrink-0 st:px-2 st:text-xs"
                disabled={loading}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setRevision((current) => current + 1)}
              >
                {labels.retryFieldOptions}
              </Button>
            </div>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
