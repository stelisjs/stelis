import { BotIcon, CircleXIcon, SquareTerminalIcon } from "lucide-react";
import type { StepLine } from "../core/runs/projections/step-line.js";
import { stepLineView, type StepLineLabels } from "./step-line.js";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "./ui/trace.js";

export function ChatStep({
  step,
  labels,
}: {
  step: StepLine;
  labels: StepLineLabels;
}) {
  const { status, title, error, output } = stepLineView(step, labels);
  const line = (
    <TraceLine status={status} title={title}>
      <TraceIcon>
        {status === "error" ? (
          <CircleXIcon />
        ) : step.kind === "session" ? (
          <BotIcon />
        ) : (
          <SquareTerminalIcon />
        )}
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
    </TraceLine>
  );
  return (
    <Trace className="stelis-chat-step">
      {error === undefined && output.length === 0 ? (
        line
      ) : (
        <TraceCollapsible>
          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <div className="st:flex st:max-h-60 st:flex-col st:gap-2 st:overflow-auto st:rounded-md st:bg-muted st:p-3 st:font-mono st:text-xs">
              {error === undefined ? null : (
                <p className="st:m-0 st:text-destructive">{error}</p>
              )}
              {output.length === 0 ? null : (
                <ol className="st:m-0 st:list-none st:p-0 st:whitespace-pre-wrap">
                  {output.map(({ text, muted }, index) => (
                    <li
                      key={index}
                      className={
                        muted ? "st:min-h-lh" : "st:min-h-lh st:text-foreground"
                      }
                    >
                      {text}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
    </Trace>
  );
}
