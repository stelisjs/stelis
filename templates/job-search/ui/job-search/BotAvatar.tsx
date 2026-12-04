import { Squishmoji, type ChatSquishmoji } from "stelisjs/react";
import {
  APPLICATION_WRITER,
  CV_TAILOR,
  DEDUPLICATOR,
  JOB_RESEARCHER,
  RESEARCHER,
} from "../../events/schema.ts";
import { cn } from "./lib/utils.ts";

const FACES: Record<string, ChatSquishmoji> = {
  [RESEARCHER]: { seed: "search", shape: "lion", expression: "curious" },
  [DEDUPLICATOR]: { seed: "filter", shape: "star", expression: "suspicious" },
  [JOB_RESEARCHER]: { seed: "find", shape: "hexagon", expression: "attentive" },
  [CV_TAILOR]: { seed: "cut", shape: "triangle", expression: "determined" },
  [APPLICATION_WRITER]: { seed: "sage", shape: "octagon", expression: "happy" },
};

export function BotAvatar({
  bot,
  className,
}: {
  bot: string;
  className?: string;
}) {
  return (
    <Squishmoji
      {...(FACES[bot] ?? { seed: bot, shape: "all", expression: "all" })}
      size="100%"
      className={cn("shrink-0", className ?? "size-6")}
      animOnHover
    />
  );
}
