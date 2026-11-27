import { BotIcon, TerminalIcon } from "lucide-react";
import { Children, type ReactNode } from "react";
import { stepLineView, type StepLine } from "stelisjs/react";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "./components/ui/trace.tsx";

function titleOf(stage: string, step: StepLine, error: string | undefined) {
  if (error !== undefined) {
    return { lead: `${stage} failed:`, rest: error };
  }
  return {
    lead: `${stage}:`,
    rest: step.kind === "session" ? "agent session" : (step.name ?? ""),
  };
}

export function StepTrace({
  stage,
  step,
  defaultOpen,
  children,
}: {
  stage: string;
  step: StepLine;
  defaultOpen?: boolean;
  children?: ReactNode;
}) {
  const { status, error, output } = stepLineView(step);
  const { lead, rest } = titleOf(stage, step, error);
  const logged = error !== undefined || output.length > 0;
  const line = (
    <TraceLine status={status} title={`${lead} ${rest}`} className="text-xs">
      <TraceIcon>
        {step.kind === "session" ? <BotIcon /> : <TerminalIcon />}
      </TraceIcon>
      <TraceTitle>
        <strong className="font-semibold">{lead}</strong> {rest}
      </TraceTitle>
    </TraceLine>
  );
  if (!logged && Children.toArray(children).length === 0) {
    return line;
  }
  return (
    <TraceCollapsible defaultOpen={defaultOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="grid grid-cols-1 gap-2">
        {logged && (
          <div className="flex max-h-[60vh] flex-col gap-2 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs">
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
        )}
        {children}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
