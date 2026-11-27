import { BotIcon, CircleXIcon, SquareTerminalIcon } from "lucide-react";
import { stepLineView, type StepLine } from "stelisjs/react";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "./components/ui/trace.tsx";

function Line({ step }: { step: StepLine }) {
  const { status, title, error, output } = stepLineView(step);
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
  if (error === undefined && output.length === 0) {
    return line;
  }
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <div className="flex max-h-[60vh] flex-col gap-2 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">
          {error !== undefined && <p className="text-destructive">{error}</p>}
          {output.length > 0 && (
            <ol className="whitespace-pre-wrap">
              {output.map(({ text, muted }, index) => (
                <li
                  key={index}
                  className={muted ? "min-h-lh" : "min-h-lh text-foreground"}
                >
                  {text}
                </li>
              ))}
            </ol>
          )}
        </div>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

export function StepTrace({ lines }: { lines: StepLine[] }) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <Trace>
      {lines.map((step) => (
        <Line key={step.id} step={step} />
      ))}
    </Trace>
  );
}
