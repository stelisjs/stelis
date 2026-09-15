import type { ReactNode } from "react";
import type { Envelope } from "stelisjs/react";

export type NavigateTimeline = (id: string) => void;

export function TimelineLink({
  id,
  onNavigate,
  children,
}: {
  id: string;
  onNavigate: NavigateTimeline;
  children: ReactNode;
}) {
  return (
    <a
      href={`#timeline-${id}`}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onNavigate(id);
      }}
    >
      {children}
    </a>
  );
}

export function EventLink({
  event,
  onNavigate,
}: {
  event: Envelope;
  onNavigate: NavigateTimeline;
}) {
  return (
    <TimelineLink id={`event-${event.id}`} onNavigate={onNavigate}>
      #{event.position} {event.type}
    </TimelineLink>
  );
}
