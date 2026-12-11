import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible.js";

export function ChatDisclosure({
  label,
  summary,
  attention,
  className,
  children,
}: {
  label: ReactNode;
  summary?: ReactNode;
  attention?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Collapsible
      className={["stelis-chat-disclosure", className]
        .filter(Boolean)
        .join(" ")}
    >
      <CollapsibleTrigger className="stelis-chat-disclosure-trigger">
        <span>{label}</span>
        {summary !== undefined && <small>{summary}</small>}
        {attention !== undefined && (
          <i className="stelis-chat-disclosure-attention" title={attention} />
        )}
        <ChevronRightIcon aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="stelis-chat-disclosure-content">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
