import { useId } from "react";
import type { BotTrigger } from "../stelisEvents.js";
import type { ChatLabels } from "./chat.js";
import type { ChatRegistry } from "./dynamic-chat-bots.js";

const choiceValue = (trigger: Pick<BotTrigger, "kind" | "type">) =>
  `${trigger.kind}:${trigger.type}`;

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
    : registry.commands[0]
      ? { kind: "command" as const, type: registry.commands[0].name }
      : undefined;
  const update = (index: number, patch: Partial<BotTrigger>) =>
    onChange(triggers.map((trigger, at) => (at === index ? { ...trigger, ...patch } : trigger)));
  const addButton =
    first === undefined ? null : (
      <button
        type="button"
        className="stelis-chat-add-trigger"
        disabled={disabled}
        onClick={() => onChange([...triggers, { ...first, message: "" }])}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        {labels.addTrigger}
      </button>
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
            const known = (trigger.kind === "event" ? registry.events : registry.commands).some(
              (entry) => entry.name === trigger.type,
            );
            return (
              <li key={index} className="stelis-chat-trigger">
                <div className="stelis-chat-trigger-head">
                  <label className="stelis-chat-visually-hidden" htmlFor={`${id}-${index}-type`}>
                    {labels.triggerOn}
                  </label>
                  <select
                    id={`${id}-${index}-type`}
                    value={choiceValue(trigger)}
                    disabled={disabled}
                    onChange={(event) => {
                      const [kind, ...rest] = event.target.value.split(":");
                      update(index, { kind: kind as BotTrigger["kind"], type: rest.join(":") });
                    }}
                  >
                    {!known && <option value={choiceValue(trigger)}>{trigger.type || "—"}</option>}
                    {groups.map((candidate) =>
                      candidate.entries.length === 0 ? null : (
                        <optgroup key={candidate.kind} label={candidate.label}>
                          {candidate.entries.map((choice) => (
                            <option
                              key={choice.name}
                              value={choiceValue({ kind: candidate.kind, type: choice.name })}
                            >
                              {choice.name}
                            </option>
                          ))}
                        </optgroup>
                      ),
                    )}
                  </select>
                  <button
                    type="button"
                    className="stelis-chat-trigger-remove"
                    aria-label={`${labels.removeTrigger}: ${trigger.type}`}
                    disabled={disabled}
                    onClick={() => onChange(triggers.filter((_, at) => at !== index))}
                  >
                    ×
                  </button>
                </div>
                <div className="stelis-chat-trigger-message">
                  <label htmlFor={`${id}-${index}-message`}>{labels.triggerMessage}</label>
                  <textarea
                    id={`${id}-${index}-message`}
                    rows={4}
                    value={trigger.message}
                    disabled={disabled}
                    onChange={(event) => update(index, { message: event.target.value })}
                  />
                </div>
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
