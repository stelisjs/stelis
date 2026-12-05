import { Squishmoji, type ChatSquishmoji } from "stelisjs/react";
import { APPLICATION_WRITER, ASSISTANT } from "../../events/schema.ts";
import { cn } from "./lib/utils.ts";

const FACES: Record<string, ChatSquishmoji> = {
  [ASSISTANT]: { seed: "find", shape: "hexagon", expression: "attentive" },
  [APPLICATION_WRITER]: {
    seed: "apply",
    shape: "triangle",
    expression: "determined",
  },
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
