import { cn } from "cn";
import { FlowerIcon, MessageSquareIcon, PanelLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";

function RailButton({
  label,
  active,
  onClick,
  children,
  ...aria
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  "aria-current"?: true;
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              "flex size-8 items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
              active
                ? "bg-card text-foreground"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
            )}
            onClick={onClick}
            {...aria}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function NavRail({
  sidebarShown,
  onToggleSidebar,
  onShowChat,
  stelisOpen,
  onOpenStelis,
}: {
  sidebarShown: boolean;
  onToggleSidebar: () => void;
  onShowChat: () => void;
  stelisOpen: boolean;
  onOpenStelis: () => void;
}) {
  return (
    <TooltipProvider>
      <nav
        aria-label="Factory"
        className="mx-2 flex w-12 shrink-0 flex-col items-center gap-2 rounded-xl bg-card/25 py-2"
      >
        <RailButton
          label="Toggle sidebar"
          active={false}
          aria-expanded={sidebarShown}
          onClick={onToggleSidebar}
        >
          <PanelLeftIcon />
        </RailButton>
        <hr className="w-6 border-foreground/10" />
        <RailButton
          label="Chat"
          active={sidebarShown}
          aria-current={sidebarShown || undefined}
          onClick={onShowChat}
        >
          <MessageSquareIcon />
        </RailButton>
        <RailButton
          label="Stelis"
          active={stelisOpen}
          aria-haspopup="dialog"
          aria-expanded={stelisOpen}
          onClick={onOpenStelis}
        >
          <FlowerIcon className="text-selected" />
        </RailButton>
      </nav>
    </TooltipProvider>
  );
}
