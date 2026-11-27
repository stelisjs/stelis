import {
  CircleCheckIcon,
  CircleXIcon,
  LoaderCircleIcon,
  WrenchIcon,
} from "lucide-react";
import type { ChatEntry } from "stelisjs/react";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "./components/ui/trace.tsx";

type ToolStatus = NonNullable<ChatEntry["tool"]>["status"];

const LINE_STATUS = {
  running: "running",
  failed: "error",
  done: undefined,
} as const;

const ICON = {
  running: <LoaderCircleIcon className="animate-spin" />,
  failed: <CircleXIcon />,
  done: <CircleCheckIcon />,
};

const toolTitle = (status: ToolStatus, name: string) =>
  status === "running"
    ? `Running ${name}`
    : status === "failed"
      ? `Failed to run ${name}`
      : `Ran ${name}`;

export function ToolRun({ tools }: { tools: readonly ChatEntry[] }) {
  const statuses = tools.map(({ tool }) => tool?.status ?? "done");
  const running = statuses.includes("running");
  const count = tools.length === 1 ? "1 tool" : `${tools.length} tools`;
  const title = `${running ? "Running" : "Ran"} ${count}`;
  return (
    <section
      aria-label="Tools"
      className="my-1 flex justify-end font-sans text-sm text-foreground"
    >
      <TraceCollapsible className="w-fit max-w-full items-end">
        <TraceCollapsibleTrigger>
          <TraceLine
            status={
              running
                ? "running"
                : statuses.includes("failed")
                  ? "error"
                  : undefined
            }
            title={title}
            className="text-xs"
          >
            <TraceIcon>
              <WrenchIcon />
            </TraceIcon>
            <TraceTitle>{title}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="mx-0 border-l-0 px-0">
          <ul className="grid justify-items-end gap-2">
            {tools.map(({ id, text }, index) => {
              const status = statuses[index]!;
              return (
                <li key={id}>
                  <TraceLine
                    status={LINE_STATUS[status]}
                    title={toolTitle(status, text)}
                    className="text-xs"
                  >
                    <TraceIcon>{ICON[status]}</TraceIcon>
                    <TraceTitle>{toolTitle(status, text)}</TraceTitle>
                  </TraceLine>
                </li>
              );
            })}
          </ul>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </section>
  );
}
