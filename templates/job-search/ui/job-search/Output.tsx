import { cn } from "./lib/utils.ts";

export function Output({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <pre
      className={cn(
        "max-h-[60vh] overflow-auto rounded-lg border bg-card p-3 font-mono text-xs whitespace-pre-wrap",
        className,
      )}
    >
      {text}
    </pre>
  );
}
