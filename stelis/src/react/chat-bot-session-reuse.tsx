import { useState } from "react";
import { Checkbox } from "./ui/checkbox.js";
import { Input } from "./ui/input.js";
import { Label } from "./ui/label.js";
import type { ChatLabels } from "./chat.js";

export type SessionReuse = ReturnType<typeof useSessionReuse>;

export function useSessionReuse(savedWithinMs: number, reopens: boolean) {
  const [perMessage, setPerMessage] = useState(savedWithinMs === 0);
  const [minutes, setMinutes] = useState(minutesLabel(savedWithinMs));
  const parsed = Number(minutes);
  return {
    perMessage,
    setPerMessage,
    minutes,
    setMinutes,
    invalid: reopens && !perMessage && (!minutes.trim() || !Number.isFinite(parsed) || parsed <= 0),
    withinMs: perMessage ? 0 : Math.round(parsed * 60_000),
    reset(withinMs: number) {
      setPerMessage(withinMs === 0);
      setMinutes(minutesLabel(withinMs));
    },
  };
}

export function ChatBotSessionReuse({
  id,
  reuse,
  defaultWithinMs,
  error,
  labels,
  onPerMessageChange,
}: {
  id: string;
  reuse: SessionReuse;
  defaultWithinMs: number;
  error?: string;
  labels: ChatLabels;
  onPerMessageChange(): void;
}) {
  return (
    <>
      <Label className="stelis-chat-config-check">
        <Checkbox
          checked={reuse.perMessage}
          onCheckedChange={(checked) => {
            reuse.setPerMessage(checked === true);
            if (!checked && !reuse.minutes.trim()) {
              reuse.setMinutes(minutesLabel(defaultWithinMs));
            }
            onPerMessageChange();
          }}
        />
        <span>{labels.newSessionPerMessage}</span>
      </Label>
      {!reuse.perMessage && (
        <div className="stelis-chat-config-field">
          <Label htmlFor={`${id}-reuse-minutes`}>{labels.reuseSessionMinutes}</Label>
          <Input
            id={`${id}-reuse-minutes`}
            type="number"
            min={0}
            step="any"
            value={reuse.minutes}
            aria-describedby={`${id}-reuse-help${error ? ` ${id}-reuse-error` : ""}`}
            aria-invalid={Boolean(error)}
            onChange={(event) => reuse.setMinutes(event.target.value)}
          />
          {error && (
            <p id={`${id}-reuse-error`} className="stelis-chat-config-error">
              {error}
            </p>
          )}
          <p id={`${id}-reuse-help`}>{labels.reuseSessionHelp}</p>
        </div>
      )}
    </>
  );
}

function minutesLabel(withinMs: number) {
  return withinMs > 0 ? String(withinMs / 60_000) : "";
}
