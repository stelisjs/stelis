import { BotIcon, BriefcaseIcon, SearchIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";

function RailButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex size-8 items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
              active
                ? "bg-card text-foreground"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
            )}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function NavRail() {
  const page = useStore((state) => state.page);
  const assistantChannel = useStore((state) => state.assistantChannel);
  const { OpenJobs, OpenSearches, OpenAssistant } = useCommands();
  return (
    <TooltipProvider>
      <nav
        aria-label="Job search"
        className="mx-2 flex w-12 shrink-0 flex-col items-center gap-2 rounded-xl bg-card/25 py-2"
      >
        <RailButton
          label="Jobs"
          active={page !== "searches"}
          onClick={() => OpenJobs()}
        >
          <BriefcaseIcon />
        </RailButton>
        <RailButton
          label="Searches"
          active={page === "searches"}
          onClick={() => OpenSearches({})}
        >
          <SearchIcon />
        </RailButton>
        <RailButton
          label="Assistant"
          active={false}
          onClick={() =>
            OpenAssistant(
              assistantChannel === undefined
                ? {}
                : { channel: assistantChannel },
            )
          }
        >
          <BotIcon />
        </RailButton>
      </nav>
    </TooltipProvider>
  );
}
